package ctx;

import java.util.*;

/** Minimal JSON reader/writer (the JDK has none). Objects -> LinkedHashMap, arrays -> List, numbers -> Double. */
final class Json {
    private Json() {}
    private static final int MAX_DEPTH = 64;

    static Object parse(String s) {
        var p = new Parser(s);
        Object v = p.value(0);
        p.ws();
        if (p.i != s.length()) throw new IllegalArgumentException("Unexpected data after JSON value");
        return v;
    }

    private static final class Parser {
        final String s; int i;
        Parser(String s) { this.s = s; }
        IllegalArgumentException err(String m) { return new IllegalArgumentException("Invalid JSON: " + m + " at " + i); }
        void ws() { while (i < s.length() && Character.isWhitespace(s.charAt(i))) i++; }
        char peek() { if (i >= s.length()) throw err("unexpected end"); return s.charAt(i); }
        void expect(char c) { if (peek() != c) throw err("expected '" + c + "'"); i++; }

        Object value(int depth) {
            if (depth > MAX_DEPTH) throw err("nesting too deep");
            ws();
            return switch (peek()) {
                case '{' -> object(depth);
                case '[' -> array(depth);
                case '"' -> string();
                case 't' -> literal("true", Boolean.TRUE);
                case 'f' -> literal("false", Boolean.FALSE);
                case 'n' -> literal("null", null);
                default -> number();
            };
        }
        Object literal(String word, Object v) {
            if (!s.startsWith(word, i)) throw err("bad literal");
            i += word.length(); return v;
        }
        Map<String, Object> object(int depth) {
            var m = new LinkedHashMap<String, Object>();
            expect('{'); ws();
            if (peek() == '}') { i++; return m; }
            while (true) {
                ws(); String k = string(); ws(); expect(':');
                m.put(k, value(depth + 1)); ws();
                if (peek() == ',') { i++; continue; }
                expect('}'); return m;
            }
        }
        List<Object> array(int depth) {
            var l = new ArrayList<Object>();
            expect('['); ws();
            if (peek() == ']') { i++; return l; }
            while (true) {
                l.add(value(depth + 1)); ws();
                if (peek() == ',') { i++; continue; }
                expect(']'); return l;
            }
        }
        String string() {
            expect('"');
            var sb = new StringBuilder();
            while (true) {
                char c = peek(); i++;
                if (c == '"') return sb.toString();
                if (c < 0x20) throw err("control character in string");
                if (c != '\\') { sb.append(c); continue; }
                char e = peek(); i++;
                switch (e) {
                    case '"', '\\', '/' -> sb.append(e);
                    case 'b' -> sb.append('\b'); case 'f' -> sb.append('\f');
                    case 'n' -> sb.append('\n'); case 'r' -> sb.append('\r'); case 't' -> sb.append('\t');
                    case 'u' -> {
                        if (i + 4 > s.length()) throw err("bad unicode escape");
                        try { sb.append((char) Integer.parseInt(s.substring(i, i + 4), 16)); }
                        catch (NumberFormatException x) { throw err("bad unicode escape"); }
                        i += 4;
                    }
                    default -> throw err("bad escape");
                }
            }
        }
        private static final java.util.regex.Pattern NUMBER =
            java.util.regex.Pattern.compile("-?(0|[1-9]\\d*)(\\.\\d+)?([eE][+-]?\\d+)?");

        Double number() {
            int st = i;
            while (i < s.length() && "+-0123456789.eE".indexOf(s.charAt(i)) >= 0) i++;
            if (st == i) throw err("unexpected character");
            String token = s.substring(st, i);
            if (!NUMBER.matcher(token).matches()) throw err("bad number");   // rejects +1, .5, 5., 01, 1e
            double d = Double.parseDouble(token);
            if (!Double.isFinite(d)) throw err("number out of range");        // 1e999 overflows to infinity
            return d;
        }
    }

    static String write(Object o) { var sb = new StringBuilder(); write(o, sb); return sb.toString(); }

    private static void write(Object o, StringBuilder sb) {
        switch (o) {
            case null -> sb.append("null");
            case String s -> quote(s, sb);
            case Boolean b -> sb.append(b);
            case Integer n -> sb.append(n);
            case Long n -> sb.append(n);
            case Double d -> sb.append(Double.isFinite(d) ? d.toString() : "0");
            case Map<?, ?> m -> {
                sb.append('{'); boolean first = true;
                for (var e : m.entrySet()) { if (!first) sb.append(','); first = false; quote(String.valueOf(e.getKey()), sb); sb.append(':'); write(e.getValue(), sb); }
                sb.append('}');
            }
            case Collection<?> c -> {
                sb.append('['); boolean first = true;
                for (var v : c) { if (!first) sb.append(','); first = false; write(v, sb); }
                sb.append(']');
            }
            default -> quote(String.valueOf(o), sb);
        }
    }

    private static void quote(String s, StringBuilder sb) {
        sb.append('"');
        for (int k = 0; k < s.length(); k++) {
            char c = s.charAt(k);
            switch (c) {
                case '"' -> sb.append("\\\""); case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n"); case '\r' -> sb.append("\\r"); case '\t' -> sb.append("\\t");
                default -> { if (c < 0x20) sb.append(String.format("\\u%04x", (int) c)); else sb.append(c); }
            }
        }
        sb.append('"');
    }
}
