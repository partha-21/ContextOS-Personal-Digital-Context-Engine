package ctx;

import java.util.*;
import java.util.regex.*;

/** Shared text helpers: tokenizing, light stemming, similarity, sentence splitting. */
final class Text {
    private Text() {}
    static final Set<String> STOP = Set.of(
        "a","an","and","are","as","at","be","but","by","can","did","do","does","for","from","had","has","have","how","if","in","is","it","its",
        "me","my","no","not","of","on","or","our","so","than","that","the","their","then","this","to","up","us","was","we","were","what","when",
        "where","which","who","why","will","with","you","your","there","these","those","been","being","into","also","about");
    private static final Pattern WORD = Pattern.compile("[a-z0-9]+");

    /**
     * Light stemming. Plurals: -ies -> -y, -sses/-xes/-ches/-shes/-zzes drop "es", other plain -s is dropped
     * (so databases, issues, updates and choices match their singulars) while -ss/-us/-is words stay intact.
     */
    static String stem(String w) {
        if (w.length() > 5 && w.endsWith("ing")) return w.substring(0, w.length() - 3);
        if (w.length() > 4 && w.endsWith("ed")) return w.substring(0, w.length() - 2);
        if (w.length() > 4 && w.endsWith("ies")) return w.substring(0, w.length() - 3) + "y";
        if (w.length() > 4 && (w.endsWith("sses") || w.endsWith("xes") || w.endsWith("ches") || w.endsWith("shes") || w.endsWith("zzes")))
            return w.substring(0, w.length() - 2);
        if (w.length() > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is"))
            return w.substring(0, w.length() - 1);
        return w;
    }

    private static final Pattern NUMBER = Pattern.compile("\\d[\\d,]*(?:\\.\\d+)?");

    /** Whole numeric tokens, normalized: "1,500" and "1500" are equal, "1.50" equals "1.5", but "15" never matches "150". */
    static Set<String> numbers(String text) {
        var out = new HashSet<String>();
        Matcher m = NUMBER.matcher(text);
        while (m.find()) {
            String s = m.group().replace(",", "");
            if (s.contains(".")) {
                s = s.replaceAll("0+$", "");
                if (s.endsWith(".")) s = s.substring(0, s.length() - 1);
            }
            out.add(s);
        }
        return out;
    }

    /** Content tokens: lowercase alphanumerics, stop words removed, stemmed, at least minLen characters. */
    static List<String> tokens(String text, int minLen) {
        var out = new ArrayList<String>();
        Matcher m = WORD.matcher(text.toLowerCase(Locale.ROOT));
        while (m.find()) { String w = m.group(); if (w.length() >= minLen && !STOP.contains(w)) out.add(stem(w)); }
        return out;
    }

    static double jaccard(Set<String> a, Set<String> b) {
        if (a.isEmpty() && b.isEmpty()) return 0;
        int inter = 0; for (var x : a) if (b.contains(x)) inter++;
        return (double) inter / (a.size() + b.size() - inter);
    }

    private static final Pattern SPLIT = Pattern.compile("(?<=[.!?])\\s+|\\n+");
    static List<String> sentences(String text) {
        var out = new ArrayList<String>();
        for (String s : SPLIT.split(text)) { s = s.replaceFirst("^\\s*([-*\u2022]|\\d+[.)])\\s+", "").strip(); if (!s.isEmpty()) out.add(s); }
        return out;
    }
}
