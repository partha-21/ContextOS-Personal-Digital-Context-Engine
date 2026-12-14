package ctx;

import java.util.*;
import java.util.regex.*;

/** Checks an answer against the passages it was given: bad citations, invented numbers, and sentences with no support. */
final class Verify {
    private Verify() {}
    record Report(double score, boolean abstained, List<String> unsupported, List<Integer> badCitations) {}

    private static final Pattern CITE = Pattern.compile("\\[(\\d+)]");
    /** An abstention phrase plus the words that complete it, up to the next comma or full stop. */
    private static final Pattern ABSTAIN = Pattern.compile(
        "(?i)(?:(?:don't|do not|doesn't|does not|cannot|can't|couldn't|could not|unable to)\\s+(?:know|find|answer|tell|say|determine|locate)"
            + "|(?:not enough|insufficient|no relevant|no)\\s+information"
            + "|not\\s+(?:mentioned|stated|found|provided|present|specified|discussed))[^,;.!?]*");
    private static final double MIN_SUPPORT = 0.5;

    static Report verify(String answer, List<String> passages) {
        var tokens = new ArrayList<Set<String>>();
        var numbers = new ArrayList<Set<String>>();
        for (var p : passages) { tokens.add(new HashSet<>(Text.tokens(p, 3))); numbers.add(Text.numbers(p)); }
        var all = java.util.stream.IntStream.range(0, passages.size()).boxed().toList();
        var bad = new TreeSet<Integer>();
        var unsupported = new ArrayList<String>();
        boolean sawAbstention = false;
        int checked = 0, ok = 0;

        for (String sentence : Text.sentences(answer)) {
            var cited = new ArrayList<Integer>();
            boolean citedAny = false;
            Matcher m = CITE.matcher(sentence);
            while (m.find()) {
                citedAny = true;
                int n = m.group(1).length() > 6 ? Integer.MAX_VALUE : Integer.parseInt(m.group(1));
                if (n < 1 || n > passages.size()) bad.add(n); else cited.add(n - 1);
            }
            String plain = CITE.matcher(sentence).replaceAll(" ");
            String claim = ABSTAIN.matcher(plain).replaceAll(" ");      // what is left once abstention wording is removed
            if (!claim.equals(plain)) sawAbstention = true;
            Set<String> claimNumbers = Text.numbers(claim);
            var content = new ArrayList<>(new LinkedHashSet<>(Text.tokens(claim, 3)));
            if (content.size() < 3 && claimNumbers.isEmpty()) continue;   // heading, short phrase, or a pure abstention
            checked++;
            if (citedAny && cited.isEmpty()) { unsupported.add(clip(sentence)); continue; }   // only invalid citations: no fallback to other passages
            var pool = cited.isEmpty() ? all : cited;
            var support = new HashSet<String>();
            var supportNumbers = new HashSet<String>();
            for (int p : pool) { support.addAll(tokens.get(p)); supportNumbers.addAll(numbers.get(p)); }
            long found = content.stream().filter(support::contains).count();
            boolean wordsOk = content.isEmpty() || (double) found / content.size() >= MIN_SUPPORT;
            if (wordsOk && supportNumbers.containsAll(claimNumbers)) ok++; else unsupported.add(clip(sentence));
        }
        double score = checked == 0 ? 1.0 : Math.round((double) ok / checked * 100) / 100.0;
        return new Report(score, sawAbstention && checked == 0, unsupported, new ArrayList<>(bad));
    }

    private static String clip(String s) { return s.length() > 160 ? s.substring(0, 157) + "..." : s; }
}
