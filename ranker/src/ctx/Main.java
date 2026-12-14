package ctx;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.Executors;

/** ContextOS ranker: a small, dependency-free Java 25 service that improves retrieval, checks answers and merges subjects. */
public final class Main {
    sealed interface Reply permits Ok, Fail {}
    record Ok(Object body) implements Reply {}
    record Fail(int status, String message) implements Reply {}

    static final ScopedValue<String> REQUEST_ID = ScopedValue.newInstance();   // final in Java 25
    static final int MAX_BODY = 2 * 1024 * 1024;

    public static void main(String[] args) throws IOException {
        var server = start(env("RANKER_HOST", "127.0.0.1"), Integer.parseInt(env("RANKER_PORT", "8090")), System.getenv("RANKER_SECRET"));
        Runtime.getRuntime().addShutdownHook(new Thread(() -> server.stop(1)));
        log("ranker listening on " + server.getAddress() + " (Java " + Runtime.version().feature() + ", virtual threads)");
    }

    static HttpServer start(String host, int port, String secret) throws IOException {
        var server = HttpServer.create(new InetSocketAddress(host, port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());       // one cheap virtual thread per request
        server.createContext("/", ex -> ScopedValue.where(REQUEST_ID, UUID.randomUUID().toString().substring(0, 8)).run(() -> handle(ex, secret)));
        server.start();
        return server;
    }

    static void handle(HttpExchange ex, String secret) {
        Reply reply;
        try { reply = route(ex, secret); }
        catch (IllegalArgumentException e) { reply = new Fail(400, e.getMessage()); }
        catch (Exception e) { log("error: " + e); reply = new Fail(500, "Internal error"); }
        try (ex) {
            int status; Object body;
            switch (reply) {
                case Ok ok -> { status = 200; body = ok.body(); }
                case Fail f -> { status = f.status(); body = Map.of("error", f.message()); }
            }
            byte[] bytes = Json.write(body).getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
            ex.sendResponseHeaders(status, bytes.length);
            ex.getResponseBody().write(bytes);
        } catch (IOException e) { log("write failed: " + e.getMessage()); }
    }

    static Reply route(HttpExchange ex, String secret) throws IOException {
        String path = ex.getRequestURI().getPath(), method = ex.getRequestMethod();
        if (path.equals("/health")) return method.equals("GET") ? new Ok(Map.of("ok", true, "java", Runtime.version().feature())) : new Fail(405, "Use GET");
        if (secret != null && !secret.isEmpty()) {
            String given = Optional.ofNullable(ex.getRequestHeaders().getFirst("X-Ranker-Secret")).orElse("");
            if (!MessageDigest.isEqual(given.getBytes(StandardCharsets.UTF_8), secret.getBytes(StandardCharsets.UTF_8))) return new Fail(401, "Bad secret");
        }
        if (!method.equals("POST")) return new Fail(405, "Use POST");
        byte[] raw = ex.getRequestBody().readNBytes(MAX_BODY + 1);
        if (raw.length > MAX_BODY) return new Fail(413, "Body too large");
        var body = obj(Json.parse(new String(raw, StandardCharsets.UTF_8)));
        return switch (path) {
            case "/rerank" -> rerank(body);
            case "/verify" -> verify(body);
            case "/resolve" -> resolve(body);
            default -> new Fail(404, "Unknown route");
        };
    }

    static Reply rerank(Map<String, Object> b) {
        String question = str(b.get("question"), "question", 2000);
        var cands = new ArrayList<Rank.Candidate>();
        for (Object o : list(b.get("candidates"), "candidates", 200)) {
            var c = obj(o);
            Object d = c.get("date");
            cands.add(new Rank.Candidate(idOf(c.get("id")), str(c.get("text"), "text", 20000), d instanceof String s ? s : null));
        }
        int k = b.get("k") instanceof Double d ? (int) Math.max(1, Math.min(50, d)) : 5;
        var out = new ArrayList<Map<String, Object>>();
        for (var r : Rank.rerank(question, cands, k)) out.add(Map.of("id", r.id(), "score", r.score()));
        return new Ok(Map.of("ranked", out));
    }

    static Reply verify(Map<String, Object> b) {
        var passages = new ArrayList<String>();
        for (Object o : list(b.get("passages"), "passages", 50)) passages.add(str(o, "passage", 20000));
        var r = Verify.verify(str(b.get("answer"), "answer", 20000), passages);
        return new Ok(Map.of("score", r.score(), "abstained", r.abstained(), "unsupported", r.unsupported(), "badCitations", r.badCitations()));
    }

    static Reply resolve(Map<String, Object> b) {
        var subjects = new ArrayList<String>(); var known = new ArrayList<String>();
        for (Object o : list(b.get("subjects"), "subjects", 200)) subjects.add(str(o, "subject", 300));
        for (Object o : list(b.get("known"), "known", 1000)) known.add(str(o, "known subject", 300));
        return new Ok(Map.of("map", Resolve.resolve(subjects, known)));
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> obj(Object o) { if (o instanceof Map<?, ?> m) return (Map<String, Object>) m; throw new IllegalArgumentException("Expected a JSON object"); }
    static List<Object> list(Object o, String name, int max) {
        if (o instanceof List<?> l) { if (l.size() > max) throw new IllegalArgumentException(name + " has too many items (max " + max + ")"); return new ArrayList<>(l); }
        throw new IllegalArgumentException(name + " must be an array");
    }
    static String str(Object o, String name, int max) {
        if (o instanceof String s) { if (s.length() > max) throw new IllegalArgumentException(name + " is too long"); return s; }
        throw new IllegalArgumentException(name + " must be a string");
    }
    static String idOf(Object o) {
        return switch (o) {
            case String s -> s;
            case Double d when Double.isFinite(d) && d == Math.rint(d) && Math.abs(d) <= 9007199254740991.0 -> String.valueOf(d.longValue());
            case null, default -> throw new IllegalArgumentException("id must be a string or an integer");
        };
    }
    static String env(String k, String def) { String v = System.getenv(k); return v == null || v.isBlank() ? def : v; }
    static void log(String m) { System.err.println("[" + (REQUEST_ID.isBound() ? REQUEST_ID.get() : "-") + "] " + m); }
}
