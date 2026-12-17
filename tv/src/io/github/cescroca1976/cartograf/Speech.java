package io.github.cescroca1976.cartograf;

import android.os.Bundle;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Veu del televisor (motor TextToSpeech d'Android, normalment «Serveis de veu de Google»).
 * El WebView no té speechSynthesis: js/tv.js en fa una imitació que crida aquesta classe.
 * Esdeveniments cap a la web: window.__tvtts(tipus, id, posició).
 */
class Speech {
    final MainActivity act;
    TextToSpeech tts;
    boolean ready;
    String[] pending;   // id, text, lang, voice, rate (si es demana parlar abans que el motor estigui a punt)

    Speech(MainActivity a) {
        act = a;
        tts = new TextToSpeech(a, new TextToSpeech.OnInitListener() {
            public void onInit(int status) {
                ready = status == TextToSpeech.SUCCESS;
                if (!ready) return;
                tts.setOnUtteranceProgressListener(new Progress());
                act.js("window.__tvtts && window.__tvtts('voices','',0)");
                if (pending != null) {
                    String[] p = pending; pending = null;
                    speak(p[0], p[1], p[2], p[3], Float.parseFloat(p[4]));
                }
            }
        });
    }

    void event(String type, String id, int pos) {
        act.js("window.__tvtts && window.__tvtts(" + JSONObject.quote(type) + "," + JSONObject.quote(id) + "," + pos + ")");
    }

    class Progress extends UtteranceProgressListener {
        @Override public void onStart(String id) { event("start", id, 0); }
        @Override public void onDone(String id) { event("end", id, 0); }
        @Override public void onError(String id) { event("error", id, 0); }
        @Override public void onError(String id, int code) { event("error", id, code); }
        @Override public void onStop(String id, boolean interrupted) { event("stop", id, 0); }
        // Android 8+: posició de la paraula que es diu (per sincronitzar fletxes i fronteres)
        public void onRangeStart(String id, int start, int end, int frame) { event("boundary", id, start); }
    }

    List<Voice> voices() {
        List<Voice> out = new ArrayList<Voice>();
        if (!ready) return out;
        try {
            Set<Voice> vs = tts.getVoices();
            if (vs != null) for (Voice v : vs) {
                if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
                out.add(v);
            }
        } catch (Exception ignored) { }
        Collections.sort(out, new Comparator<Voice>() {
            public int compare(Voice a, Voice b) {
                int c = a.getLocale().toLanguageTag().compareTo(b.getLocale().toLanguageTag());
                if (c != 0) return c;
                if (a.isNetworkConnectionRequired() != b.isNetworkConnectionRequired()) return a.isNetworkConnectionRequired() ? 1 : -1;
                return a.getName().compareTo(b.getName());
            }
        });
        return out;
    }

    String voicesJson() {
        JSONArray arr = new JSONArray();
        try {
            int n = 0; String last = "";
            for (Voice v : voices()) {
                String tag = v.getLocale().toLanguageTag();
                n = tag.equals(last) ? n + 1 : 1; last = tag;
                JSONObject o = new JSONObject();
                o.put("voiceURI", v.getName());
                o.put("name", "Google " + v.getLocale().getDisplayLanguage(new Locale("ca")) + " " + n + (v.isNetworkConnectionRequired() ? " (en línia)" : ""));
                o.put("lang", tag);
                o.put("localService", !v.isNetworkConnectionRequired());
                arr.put(o);
            }
        } catch (Exception ignored) { }
        return arr.toString();
    }

    void speak(String id, String text, String lang, String voice, float rate) {
        if (!ready) {
            pending = new String[] { id, text, lang, voice, String.valueOf(rate) };
            return;
        }
        boolean set = false;
        if (voice != null && voice.length() > 0) {
            for (Voice v : voices()) if (v.getName().equals(voice)) { set = tts.setVoice(v) == TextToSpeech.SUCCESS; break; }
        }
        if (!set && lang != null && lang.length() > 0) tts.setLanguage(Locale.forLanguageTag(lang));
        tts.setSpeechRate(rate > 0 ? rate : 1f);
        Bundle b = new Bundle();
        b.putString(TextToSpeech.Engine.KEY_PARAM_UTTERANCE_ID, id);
        if (tts.speak(text, TextToSpeech.QUEUE_FLUSH, b, id) != TextToSpeech.SUCCESS) event("error", id, -1);
    }

    void stop() {
        pending = null;
        if (ready) tts.stop();
    }

    void shutdown() {
        try { tts.shutdown(); } catch (Exception ignored) { }
    }
}
