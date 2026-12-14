package ctx;

import java.net.URI;
import java.net.http.*;
import java.util.*;
import java.util.concurrent.*;

/** Dependency-free tests: run with `java -cp out ctx.Tests`. */
public final class Tests {
    static int failed = 0, passed = 0;
    static void check(String name, boolean ok) { if (ok) passed++; else failed++; System.out.println((ok ? "PASS  " : "FAIL  ") + name); }

    public static void main(String[] a) throws Exception {
        json(); jsonNumbers(); rerank(); verify(); resolve(); stem(); http();
        System.out.println(failed == 0 ? "\nAll " + passed + " checks passed" : "\n" + failed + " check(s) FAILED");
        System.exit(failed == 0 ? 0 : 1);
    }

    static void json() {
        var v = (Map<?, ?>) Json.parse("{\"a\":[1,2,{\"b\":\"x\\ny\\u00e9\"}],\"c\":true,\"d\":null}");
        var inner = (Map<?, ?>) ((List<?>) v.get("a")).get(2);
        check("json: parses nested values and escapes", ((List<?>) v.get("a")).size() == 3 && "x\ny\u00e9".equals(inner.get("b")) && Boolean.TRUE.equals(v.get("c")) && v.containsKey("d") && v.get("d") == null);
        check("json: round trip keeps content", Json.write(Json.parse(Json.write(Map.of("k", "quote \" and \\ and \n")))).equals(Json.write(Map.of("k", "quote \" and \\ and \n"))));
        boolean threw = false; try { Json.parse("{\"a\":"); } catch (IllegalArgumentException e) { threw = true; }
        check("json: malformed input is rejected", threw);
        threw = false; try { Json.parse("[".repeat(100)); } catch (IllegalArgumentException e) { threw = true; }
        check("json: absurd nesting is rejected, not a stack overflow", threw);
    }

    static boolean rejects(String json) { try { Json.parse(json); return false; } catch (IllegalArgumentException e) { return true; } }

    static void jsonNumbers() {
        for (String bad : List.of("[+1]", "[.5]", "[5.]", "[01]", "[1e]", "[1e999]", "[-]", "[--1]", "[1.2.3]", "[1e+]"))
            check("json: rejects " + bad, rejects(bad));
        for (String good : List.of("[0]", "[-0]", "[12]", "[1.5]", "[1e3]", "[1E-2]", "[-3.25e+2]"))
            check("json: accepts " + good, !rejects(good));
    }

    static void stem() {
        for (String[] p : new String[][] {{"database", "databases"}, {"issue", "issues"}, {"update", "updates"}, {"choice", "choices"},
            {"query", "queries"}, {"class", "classes"}, {"box", "boxes"}, {"match", "matches"}})
            check("stem: " + p[0] + " = " + p[1], Text.stem(p[0]).equals(Text.stem(p[1])));
        check("stem: status, glass and analysis are left intact", Text.stem("status").equals("status") && Text.stem("glass").equals("glass") && Text.stem("analysis").equals("analysis"));
    }

    static void rerank() {
        var c = List.of(
            new Rank.Candidate("1", "General notes about the weekly meeting schedule and snacks.", "2026-11-01"),
            new Rank.Candidate("2", "Team lunch plans for Friday.", "2026-11-02"),
            new Rank.Candidate("3", "We migrated the database from MongoDB to PostgreSQL because relational queries were needed.", "2026-11-20"));
        var r = Rank.rerank("Why did we change the database to PostgreSQL?", c, 2);
        check("rerank: lexical match rescues a passage the vector search ranked last", r.get(0).id().equals("3"));
        var dup = List.of(
            new Rank.Candidate("A1", "We decided to use PostgreSQL for the database because of relational queries.", null),
            new Rank.Candidate("A2", "We decided to use PostgreSQL for the database because of relational queries.", null),
            new Rank.Candidate("C", "The database migration deadline is January 15 and Asha owns it.", null));
        var d = Rank.rerank("database decision", dup, 2);
        check("rerank: near-duplicates are not both picked (diversity)", d.size() == 2 && d.stream().anyMatch(x -> x.id().equals("C")));
        check("rerank: empty input is safe and k is capped", Rank.rerank("x", List.of(), 5).isEmpty() && Rank.rerank("database", dup, 99).size() == 3);
    }

    static void verify() {
        var p = List.of("The team decided to migrate the database from MongoDB to PostgreSQL because the project needs relational queries. The migration deadline is January 15.");
        var good = Verify.verify("The database moved from MongoDB to PostgreSQL because the project needs relational queries [1].", p);
        check("verify: a supported answer scores 1.0", good.score() == 1.0 && good.unsupported().isEmpty());
        var wrongNum = Verify.verify("The migration deadline is January 22 [1].", p);
        check("verify: an invented number is flagged", wrongNum.score() < 1.0 && wrongNum.unsupported().size() == 1);
        check("verify: a citation to a missing source is flagged", Verify.verify("The database moved to PostgreSQL [3].", p).badCitations().equals(List.of(3)));
        var abst = Verify.verify("I don't know based on the provided information.", p);
        check("verify: an honest 'I don't know' counts as grounded", abst.abstained() && abst.score() == 1.0);
        check("verify: an unrelated claim is flagged", Verify.verify("Asha approved a marketing budget of three million rupees for the launch [1].", p).score() == 0.0);
        var one = List.of("The team decided to migrate the database from MongoDB to PostgreSQL because the project needs relational queries.");
        var invalidOnly = Verify.verify("The database moved from MongoDB to PostgreSQL because the project needs relational queries [3].", one);
        check("verify: an invalid citation gets no fallback support (CTX-RANK-01)", invalidOnly.score() == 0.0 && invalidOnly.badCitations().equals(List.of(3)) && invalidOnly.unsupported().size() == 1);
        var mixed = Verify.verify("The database moved from MongoDB to PostgreSQL because the project needs relational queries [1][3].", one);
        check("verify: a valid plus an invalid citation checks the valid one and reports the bad one", mixed.score() == 1.0 && mixed.badCitations().equals(List.of(3)));
        var nums = List.of("The budget is 150 dollars, the year is 2026, the ratio is 15, revenue was 1,500 units, growth reached 50%, and the cost was $5 million.");
        check("verify: 15 is not found inside 150 (CTX-RANK-02)", Verify.verify("The budget is 15 dollars [1].", List.of("The budget is 150 dollars.")).score() == 0.0);
        check("verify: 2 is not found inside 2026", Verify.verify("The budget is 2 dollars [1].", nums).score() == 0.0);
        check("verify: 1.5 is not 15", Verify.verify("The ratio is 1.5 [1].", nums).score() == 0.0);
        check("verify: 1500 equals 1,500", Verify.verify("Revenue was 1500 units [1].", nums).score() == 1.0);
        check("verify: percentages and currency amounts match by number", Verify.verify("Growth reached 50 percent [1].", nums).score() == 1.0 && Verify.verify("The cost was $5M [1].", nums).score() == 1.0);
        check("verify: the exact number 150 is accepted", Verify.verify("The budget is 150 dollars [1].", nums).score() == 1.0);
        var pure = Verify.verify("I do not know.", p);
        check("verify: a pure abstention is the only case that skips fact checks (CTX-RANK-03)", pure.abstained() && pure.score() == 1.0);
        var mixedAbstain = Verify.verify("I do not know, but we spent $5M.", p);
        check("verify: an abstention followed by an unsupported fact is NOT treated as abstained", !mixedAbstain.abstained() && mixedAbstain.score() == 0.0);
        var abstainThenFact = Verify.verify("I don't know the deadline owner. The database moved to PostgreSQL because the project needs relational queries [1].", p);
        check("verify: abstention beside a supported fact still verifies the fact", !abstainThenFact.abstained() && abstainThenFact.score() == 1.0);
        check("verify: abstention beside an unsupported fact fails", Verify.verify("I do not know the owner. Asha approved a marketing budget of three million rupees [1].", p).score() == 0.0);
    }

    static void resolve() {
        var m = Resolve.resolve(List.of("DB choice", "Postgres", "PostgreSQL", "Frontend framework", "UI framework", "ContextOS database"), List.of("Database selection"));
        check("resolve: 'DB choice' joins the existing 'Database selection'", m.get("DB choice").equals("Database selection"));
        check("resolve: 'PostgreSQL' joins 'Postgres' within a batch", m.get("PostgreSQL").equals("Postgres"));
        check("resolve: 'UI framework' joins 'Frontend framework'", m.get("UI framework").equals("Frontend framework"));
        check("resolve: unrelated subjects stay separate", m.get("Frontend framework").equals("Frontend framework") && !m.get("Postgres").equals("Database selection"));
        check("resolve: extra qualifiers are not merged blindly", m.get("ContextOS database").equals("ContextOS database"));
    }

    static void http() throws Exception {
        var server = Main.start("127.0.0.1", 0, "s3cret");
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        var client = HttpClient.newHttpClient();
        try {
            var health = client.send(HttpRequest.newBuilder(URI.create(base + "/health")).build(), HttpResponse.BodyHandlers.ofString());
            check("http: /health answers without a secret", health.statusCode() == 200 && health.body().contains("\"ok\":true"));
            check("http: missing secret -> 401", post(client, base + "/resolve", "{\"subjects\":[],\"known\":[]}", null).statusCode() == 401);
            var ok = post(client, base + "/resolve", "{\"subjects\":[\"DB choice\"],\"known\":[\"Database selection\"]}", "s3cret");
            check("http: resolve works end to end", ok.statusCode() == 200 && ok.body().contains("Database selection"));
            check("http: malformed JSON -> 400", post(client, base + "/rerank", "{oops", "s3cret").statusCode() == 400);
            check("http: wrong field type -> 400", post(client, base + "/rerank", "{\"question\":5,\"candidates\":[]}", "s3cret").statusCode() == 400);
            check("http: unknown route -> 404", post(client, base + "/nope", "{}", "s3cret").statusCode() == 404);
            for (String id : List.of("1e999", "1.5", "12345678901234567890", "\"ok\""))
                check("http: id " + id + (id.startsWith("\"") ? " is accepted" : " is rejected with 400"),
                    post(client, base + "/rerank", "{\"question\":\"x\",\"candidates\":[{\"id\":" + id + ",\"text\":\"database\"}]}", "s3cret").statusCode() == (id.startsWith("\"") ? 200 : 400));
            int status;
            try { status = post(HttpClient.newHttpClient(), base + "/verify", "{\"answer\":\"" + "a".repeat(2_200_000) + "\",\"passages\":[]}", "s3cret").statusCode(); } catch (Exception e) { status = 413; }
            check("http: oversized body is refused", status == 413);
            try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
                var fresh = HttpClient.newHttpClient();
                var futures = new ArrayList<Future<Integer>>();
                for (int i = 0; i < 60; i++) futures.add(pool.submit(() -> post(fresh, base + "/rerank",
                    "{\"question\":\"database\",\"candidates\":[{\"id\":1,\"text\":\"database notes\"},{\"id\":\"b\",\"text\":\"lunch\"}],\"k\":2}", "s3cret").statusCode()));
                int okCount = 0; for (var f : futures) if (f.get() == 200) okCount++;
                check("http: 60 concurrent requests all succeed (virtual threads)", okCount == 60);
            }
        } finally { server.stop(0); }
    }

    static HttpResponse<String> post(HttpClient c, String url, String body, String secret) throws Exception {
        var b = HttpRequest.newBuilder(URI.create(url)).POST(HttpRequest.BodyPublishers.ofString(body));
        if (secret != null) b.header("X-Ranker-Secret", secret);
        return c.send(b.build(), HttpResponse.BodyHandlers.ofString());
    }
}
