package ctx;

import java.util.*;

/** Entity resolution for decision subjects: "DB choice", "Database selection" and "database" become one subject. */
final class Resolve {
    private Resolve() {}
    private static final Map<String, String> ALIAS = Map.ofEntries(
        Map.entry("db", "database"), Map.entry("postgres", "postgresql"), Map.entry("pg", "postgresql"), Map.entry("psql", "postgresql"),
        Map.entry("mongo", "mongodb"), Map.entry("js", "javascript"), Map.entry("ts", "typescript"), Map.entry("k8s", "kubernetes"),
        Map.entry("env", "environment"), Map.entry("repo", "repository"), Map.entry("auth", "authentication"),
        Map.entry("config", "configuration"), Map.entry("infra", "infrastructure"), Map.entry("ui", "frontend"));
    private static final Set<String> GENERIC = Set.of("selection", "choice", "decision", "choose", "chosen", "use", "using", "tool", "tech",
        "technology", "stack", "approach", "option", "system", "migration", "change");
    private static final double THRESHOLD = 0.6;     // conservative: a wrong merge is worse than a missed one

    static Set<String> key(String subject) {
        var out = new TreeSet<String>();
        for (String raw : subject.toLowerCase(Locale.ROOT).split("[^a-z0-9]+")) {
            if (raw.isEmpty() || Text.STOP.contains(raw)) continue;
            String w = ALIAS.getOrDefault(raw, raw);
            if (GENERIC.contains(w)) continue;
            out.add(Text.stem(w));
        }
        return out;
    }

    static Map<String, String> resolve(List<String> subjects, List<String> known) {
        record Entry(String name, Set<String> key) {}
        var pool = new ArrayList<Entry>();
        for (String k : known) pool.add(new Entry(k, key(k)));
        var map = new LinkedHashMap<String, String>();
        for (String s : subjects) {
            Set<String> key = key(s);
            Entry best = null; double bestScore = 0;
            if (!key.isEmpty()) for (var e : pool) {
                double sc = e.key().equals(key) ? 1.0 : Text.jaccard(key, e.key());
                if (sc >= THRESHOLD && sc > bestScore) { best = e; bestScore = sc; }
            }
            if (best != null) map.put(s, best.name());
            else { map.put(s, s); pool.add(new Entry(s, key)); }   // later subjects in the same batch can merge into this one
        }
        return map;
    }
}
