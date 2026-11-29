// Export an analysed program for Anything's Binary viewer (.binary.json):
// program facts, sections, imports, exports, strings, and every function with
// its callers, callees, disassembly and (for the most useful ones) Ghidra's
// decompiled C. Run by reverse.py through Ghidra's headless analyzer:
//   -postScript ExportBinary.java <out.binary.json> <max decompiled> <only names|->
//@category Anything

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import ghidra.app.decompiler.DecompInterface;
import ghidra.app.decompiler.DecompileOptions;
import ghidra.app.decompiler.DecompileResults;
import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;
import ghidra.program.model.address.AddressIterator;
import ghidra.program.model.listing.Data;
import ghidra.program.model.listing.Function;
import ghidra.program.model.listing.Instruction;
import ghidra.program.model.listing.InstructionIterator;
import ghidra.program.model.mem.MemoryBlock;
import ghidra.program.model.symbol.ExternalLocation;
import ghidra.program.util.DefinedStringIterator;

public class ExportBinary extends GhidraScript {

	private static final int MAX_STRINGS = 4000;
	private static final int MAX_INSTRUCTIONS = 600;
	private static final int MAX_C = 40_000;
	private static final int MAX_EDGES = 200;

	@Override
	protected void run() throws Exception {
		String[] args = getScriptArgs();
		if (args.length < 1) {
			printerr("usage: ExportBinary.java <out.binary.json> [max decompiled] [only names|-]");
			return;
		}
		File out = new File(args[0]);
		int maxDecompiled = args.length > 1 ? Integer.parseInt(args[1]) : 200;
		Set<String> only = new HashSet<>();
		if (args.length > 2 && !args[2].equals("-")) {
			only.addAll(Arrays.asList(args[2].split(",")));
		}

		JsonObject root = new JsonObject();
		root.addProperty("format", "anything-binary");
		root.addProperty("version", 1);
		root.addProperty("tool", "Ghidra " + ghidra.framework.Application.getApplicationVersion());
		root.add("program", program());
		root.add("sections", sections());
		root.add("imports", imports());
		root.add("exports", exports());
		root.add("strings", strings());
		root.add("functions", functions(maxDecompiled, only));

		out.getAbsoluteFile().getParentFile().mkdirs();
		Gson gson = new GsonBuilder().disableHtmlEscaping().create();
		try (Writer w = new OutputStreamWriter(new FileOutputStream(out), StandardCharsets.UTF_8)) {
			gson.toJson(root, w);
		}
		println("anything-binary: wrote " + out.getAbsolutePath());
	}

	private JsonObject program() {
		JsonObject p = new JsonObject();
		p.addProperty("name", currentProgram.getName());
		p.addProperty("path", currentProgram.getExecutablePath());
		p.addProperty("format", currentProgram.getExecutableFormat());
		p.addProperty("language", currentProgram.getLanguageID().getIdAsString());
		p.addProperty("compiler", currentProgram.getCompilerSpec().getCompilerSpecID().getIdAsString());
		p.addProperty("imageBase", currentProgram.getImageBase().toString());
		p.addProperty("sha256", currentProgram.getExecutableSHA256());
		p.addProperty("md5", currentProgram.getExecutableMD5());
		File file = new File(currentProgram.getExecutablePath());
		if (file.isFile()) {
			p.addProperty("size", file.length());
		}
		JsonArray entries = new JsonArray();
		AddressIterator it = currentProgram.getSymbolTable().getExternalEntryPointIterator();
		while (it.hasNext()) {
			entries.add(it.next().toString());
		}
		p.add("entryPoints", entries);
		return p;
	}

	private JsonArray sections() {
		JsonArray list = new JsonArray();
		for (MemoryBlock b : currentProgram.getMemory().getBlocks()) {
			JsonObject s = new JsonObject();
			s.addProperty("name", b.getName());
			s.addProperty("start", b.getStart().toString());
			s.addProperty("end", b.getEnd().toString());
			s.addProperty("size", b.getSize());
			s.addProperty("perms", (b.isRead() ? "r" : "-") + (b.isWrite() ? "w" : "-") + (b.isExecute() ? "x" : "-"));
			s.addProperty("initialized", b.isInitialized());
			list.add(s);
		}
		return list;
	}

	private JsonArray imports() {
		JsonArray list = new JsonArray();
		for (Function f : currentProgram.getFunctionManager().getExternalFunctions()) {
			JsonObject i = new JsonObject();
			i.addProperty("name", f.getName());
			ExternalLocation loc = f.getExternalLocation();
			i.addProperty("library", loc != null ? loc.getLibraryName() : "");
			list.add(i);
		}
		return list;
	}

	private JsonArray exports() {
		JsonArray list = new JsonArray();
		AddressIterator it = currentProgram.getSymbolTable().getExternalEntryPointIterator();
		while (it.hasNext()) {
			Address a = it.next();
			Function f = getFunctionAt(a);
			JsonObject e = new JsonObject();
			e.addProperty("address", a.toString());
			e.addProperty("name", f != null ? f.getName() : String.valueOf(getSymbolAt(a)));
			list.add(e);
		}
		return list;
	}

	private JsonArray strings() {
		JsonArray list = new JsonArray();
		for (Data d : DefinedStringIterator.forProgram(currentProgram)) {
			if (list.size() >= MAX_STRINGS || monitor.isCancelled()) {
				break;
			}
			Object v = d.getValue();
			String s = v == null ? "" : v.toString();
			if (s.length() < 4) {
				continue;
			}
			JsonObject o = new JsonObject();
			o.addProperty("address", d.getAddress().toString());
			o.addProperty("value", s.length() > 400 ? s.substring(0, 400) : s);
			list.add(o);
		}
		return list;
	}

	private JsonArray functions(int maxDecompiled, Set<String> only) throws Exception {
		List<Function> all = new ArrayList<>();
		for (Function f : currentProgram.getFunctionManager().getFunctions(true)) {
			all.add(f);
		}

		// Which to decompile: the ones asked for, else entry points and named
		// functions first, then the largest (where the logic usually is).
		Set<Function> pick = new HashSet<>();
		if (!only.isEmpty()) {
			for (Function f : all) {
				if (only.contains(f.getName()) || only.contains(f.getEntryPoint().toString())) {
					pick.add(f);
				}
			}
		}
		else {
			List<Function> ranked = new ArrayList<>();
			for (Function f : all) {
				if (!f.isThunk() && !f.isExternal()) {
					ranked.add(f);
				}
			}
			ranked.sort((a, b) -> {
				int na = a.getName().startsWith("FUN_") ? 1 : 0;
				int nb = b.getName().startsWith("FUN_") ? 1 : 0;
				if (na != nb) {
					return na - nb;
				}
				return Long.compare(b.getBody().getNumAddresses(), a.getBody().getNumAddresses());
			});
			for (int i = 0; i < ranked.size() && i < maxDecompiled; i++) {
				pick.add(ranked.get(i));
			}
		}

		DecompInterface decomp = new DecompInterface();
		decomp.setOptions(new DecompileOptions());
		decomp.openProgram(currentProgram);

		JsonArray list = new JsonArray();
		try {
			for (Function f : all) {
				if (monitor.isCancelled()) {
					break;
				}
				JsonObject o = new JsonObject();
				o.addProperty("name", f.getName());
				o.addProperty("address", f.getEntryPoint().toString());
				o.addProperty("size", f.getBody().getNumAddresses());
				o.addProperty("signature", f.getPrototypeString(false, false));
				o.addProperty("thunk", f.isThunk());
				o.add("callers", edges(f.getCallingFunctions(monitor)));
				o.add("callees", edges(f.getCalledFunctions(monitor)));

				JsonArray asm = new JsonArray();
				InstructionIterator ins = currentProgram.getListing().getInstructions(f.getBody(), true);
				while (ins.hasNext() && asm.size() < MAX_INSTRUCTIONS) {
					Instruction i = ins.next();
					JsonArray line = new JsonArray();
					line.add(i.getAddress().toString());
					line.add(hex(i.getBytes()));
					line.add(i.toString());
					asm.add(line);
				}
				o.add("disassembly", asm);

				if (pick.contains(f)) {
					monitor.setMessage("Decompiling " + f.getName());
					DecompileResults r = decomp.decompileFunction(f, 30, monitor);
					if (r != null && r.decompileCompleted() && r.getDecompiledFunction() != null) {
						String c = r.getDecompiledFunction().getC();
						o.addProperty("decompiled", c.length() > MAX_C ? c.substring(0, MAX_C) + "\n/* … cut */" : c);
					}
				}
				list.add(o);
			}
		}
		finally {
			decomp.dispose();
		}
		return list;
	}

	private JsonArray edges(Set<Function> fs) {
		JsonArray list = new JsonArray();
		for (Function g : fs) {
			if (list.size() >= MAX_EDGES) {
				break;
			}
			JsonArray e = new JsonArray();
			e.add(g.getName());
			e.add(g.getEntryPoint().toString());
			list.add(e);
		}
		return list;
	}

	private static String hex(byte[] bytes) {
		StringBuilder sb = new StringBuilder();
		for (byte b : bytes) {
			sb.append(String.format("%02x", b & 0xff));
		}
		return sb.toString();
	}
}
