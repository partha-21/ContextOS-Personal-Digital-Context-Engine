package ctx;

import java.time.LocalDate;
import java.util.*;

/** Re-ranks retrieved passages: vector rank + BM25 fused with RRF, a small recency boost, then MMR for diversity. */
final class Rank {
    private Rank() {}
    record Candidate(String id, String text, String date) {}
    record Ranked(String id, double score) {}

    private static final double K1 = 1.5, B = 0.75, RRF_K = 60, RECENCY_WEIGHT = 0.004, MMR_LAMBDA = 0.7, LEX_WEIGHT = 1.5;

    static List<Ranked> rerank(String question, List<Candidate> cands, int k) {
        int n = cands.size();
        if (n == 0) return List.of();
        var docs = new ArrayList<List<String>>();
        for (var c : cands) docs.add(Text.tokens(c.text(), 2));
        double avgLen = Math.max(1, docs.stream().mapToInt(List::size).average().orElse(1));
        var df = new HashMap<String, Integer>();
        for (var d : docs) for (var t : new HashSet<>(d)) df.merge(t, 1, Integer::sum);
        var q = new LinkedHashSet<>(Text.tokens(question, 2));

        double[] bm25 = new double[n];
        for (int i = 0; i < n; i++) {
            var tf = new HashMap<String, Integer>();
            for (var t : docs.get(i)) tf.merge(t, 1, Integer::sum);
            for (var t : q) {
                int f = tf.getOrDefault(t, 0); if (f == 0) continue;
                double idf = Math.log(1 + (n - df.get(t) + 0.5) / (df.get(t) + 0.5));
                bm25[i] += idf * f * (K1 + 1) / (f + K1 * (1 - B + B * docs.get(i).size() / avgLen));
            }
        }
        int[] lexRank = ranksDesc(bm25);          // 0 = best
        double[] recency = recency(cands);
        double[] fused = new double[n];
        for (int i = 0; i < n; i++) // i is the vector rank; passages sharing no words with the question get no lexical credit
            fused[i] = 1 / (RRF_K + i) + (bm25[i] > 0 ? LEX_WEIGHT / (RRF_K + lexRank[i]) : 0) + RECENCY_WEIGHT * recency[i];

        double max = Arrays.stream(fused).max().orElse(1);
        var sets = new ArrayList<Set<String>>();
        for (var d : docs) sets.add(new HashSet<>(d));
        var picked = new ArrayList<Integer>();
        var remaining = new ArrayList<Integer>(); for (int i = 0; i < n; i++) remaining.add(i);
        var out = new ArrayList<Ranked>();
        while (!remaining.isEmpty() && out.size() < Math.max(1, Math.min(k, n))) {
            int best = -1; double bestVal = -1e9;
            for (int i : remaining) {
                double sim = 0; for (int p : picked) sim = Math.max(sim, Text.jaccard(sets.get(i), sets.get(p)));
                double val = MMR_LAMBDA * (fused[i] / max) - (1 - MMR_LAMBDA) * sim;
                if (val > bestVal) { bestVal = val; best = i; }
            }
            picked.add(best); remaining.remove(Integer.valueOf(best));
            out.add(new Ranked(cands.get(best).id(), Math.round(fused[best] / max * 1000) / 1000.0));
        }
        return out;
    }

    private static int[] ranksDesc(double[] v) { // equal scores share a rank (0 = best)
        Integer[] idx = new Integer[v.length]; for (int i = 0; i < idx.length; i++) idx[i] = i;
        Arrays.sort(idx, (a, b) -> Double.compare(v[b], v[a]));
        int[] r = new int[v.length];
        for (int pos = 0; pos < idx.length; pos++) r[idx[pos]] = pos > 0 && v[idx[pos]] == v[idx[pos - 1]] ? r[idx[pos - 1]] : pos;
        return r;
    }

    private static double[] recency(List<Candidate> cands) {
        long[] days = new long[cands.size()]; long min = Long.MAX_VALUE, max = Long.MIN_VALUE;
        for (int i = 0; i < days.length; i++) {
            try { days[i] = LocalDate.parse(cands.get(i).date() == null ? "" : cands.get(i).date().substring(0, 10)).toEpochDay(); }
            catch (RuntimeException e) { days[i] = Long.MIN_VALUE; }
            if (days[i] != Long.MIN_VALUE) { min = Math.min(min, days[i]); max = Math.max(max, days[i]); }
        }
        double[] out = new double[days.length];
        if (max > min) for (int i = 0; i < out.length; i++) out[i] = days[i] == Long.MIN_VALUE ? 0 : (double) (days[i] - min) / (max - min);
        return out;
    }
}
