package io.github.cescroca1976.cartograf;

import android.content.SharedPreferences;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;

/**
 * Inici de sessió de Google per a televisors (OAuth «device flow»).
 * Google no deixa iniciar sessió dins d'un WebView, així que el televisor mostra un codi
 * i tu l'escrius a google.com/device des del mòbil o l'ordinador. Després el permís es renova
 * sol (token de refresc desat només en aquest Chromecast).
 * Cal un client OAuth de tipus «TV i dispositius d'entrada limitada» del MATEIX projecte de
 * Google Cloud que la web, perquè Drive el tracti com la mateixa app (permís drive.file).
 */
class GoogleAuth {
    static final String SCOPE = "https://www.googleapis.com/auth/drive.file";
    static final String DEVICE_URL = "https://oauth2.googleapis.com/device/code";
    static final String TOKEN_URL = "https://oauth2.googleapis.com/token";
    static final String REVOKE_URL = "https://oauth2.googleapis.com/revoke";

    final MainActivity act;
    final SharedPreferences prefs;
    volatile int flow;   // canvia per cancel·lar el flux en curs

    GoogleAuth(MainActivity a) { act = a; prefs = a.prefs; }

    String clientId() { String v = prefs.getString("client_id", ""); return v.length() > 0 ? v : Secrets.TV_CLIENT_ID; }
    String clientSecret() { String v = prefs.getString("client_secret", ""); return v.length() > 0 ? v : Secrets.TV_CLIENT_SECRET; }
    boolean configured() { return clientId().endsWith(".apps.googleusercontent.com") && clientSecret().length() > 0; }

    void setClient(String id, String secret) {
        prefs.edit().putString("client_id", id == null ? "" : id.trim()).putString("client_secret", secret == null ? "" : secret.trim()).remove("refresh_token").apply();
    }

    void cancel() { flow++; }

    void signOut() {
        final String rt = prefs.getString("refresh_token", null);
        prefs.edit().remove("refresh_token").apply();
        flow++;
        if (rt != null) new Thread() { public void run() {
            try { post(REVOKE_URL, "token=" + enc(rt)); } catch (Exception ignored) { }
        } }.start();
    }

    /** Demana un token d'accés: primer amb el token de refresc; si no n'hi ha, mostra el codi per a google.com/device. */
    void token(final String req) {
        final int my = ++flow;
        new Thread() { public void run() {
            try {
                if (!configured()) { fail(req, "no_tv_client", "Aquesta app encara no té el client de Google per a televisors."); return; }
                String rt = prefs.getString("refresh_token", null);
                if (rt != null) {
                    JSONObject r = post(TOKEN_URL, "client_id=" + enc(clientId()) + "&client_secret=" + enc(clientSecret())
                        + "&refresh_token=" + enc(rt) + "&grant_type=refresh_token");
                    if (r.has("access_token")) { ok(req, r); return; }
                    if ("invalid_grant".equals(r.optString("error"))) prefs.edit().remove("refresh_token").apply();
                    else { fail(req, r.optString("error", "network"), r.optString("error_description", "No s'ha pogut renovar la sessió de Google.")); return; }
                }
                JSONObject d = post(DEVICE_URL, "client_id=" + enc(clientId()) + "&scope=" + enc(SCOPE));
                if (!d.has("device_code")) { fail(req, d.optString("error", "device_code"), d.optString("error_description", "Google no ha donat cap codi.")); return; }
                JSONObject code = new JSONObject();
                code.put("stage", "code");
                code.put("user_code", d.getString("user_code"));
                code.put("verification_url", d.optString("verification_url", d.optString("verification_uri", "https://www.google.com/device")));
                code.put("expires_in", d.optInt("expires_in", 1800));
                act.reply(req, code);
                long interval = Math.max(5, d.optInt("interval", 5)) * 1000L;
                long until = System.currentTimeMillis() + d.optInt("expires_in", 1800) * 1000L;
                while (System.currentTimeMillis() < until) {
                    Thread.sleep(interval);
                    if (flow != my) return;
                    JSONObject r = post(TOKEN_URL, "client_id=" + enc(clientId()) + "&client_secret=" + enc(clientSecret())
                        + "&device_code=" + enc(d.getString("device_code")) + "&grant_type=" + enc("urn:ietf:params:oauth:grant-type:device_code"));
                    if (flow != my) return;
                    if (r.has("access_token")) {
                        if (r.has("refresh_token")) prefs.edit().putString("refresh_token", r.getString("refresh_token")).apply();
                        ok(req, r);
                        return;
                    }
                    String err = r.optString("error");
                    if ("authorization_pending".equals(err)) continue;
                    if ("slow_down".equals(err)) { interval += 5000; continue; }
                    if ("access_denied".equals(err)) { fail(req, err, "Has rebutjat el permís a Google."); return; }
                    fail(req, err, r.optString("error_description", "No s'ha pogut iniciar la sessió (" + err + ")."));
                    return;
                }
                fail(req, "expired_token", "El codi ha caducat. Torna-hi.");
            } catch (Exception e) {
                if (flow == my) fail(req, "network", "Sense connexió amb Google: " + e.getMessage());
            }
        } }.start();
    }

    void ok(String req, JSONObject r) throws Exception {
        JSONObject o = new JSONObject();
        o.put("access_token", r.getString("access_token"));
        o.put("expires_in", r.optInt("expires_in", 3600));
        act.reply(req, o);
    }

    void fail(String req, String err, String desc) {
        try {
            JSONObject o = new JSONObject();
            o.put("error", err);
            o.put("error_description", desc);
            act.reply(req, o);
        } catch (Exception ignored) { }
    }

    static String enc(String s) throws Exception { return URLEncoder.encode(s, "UTF-8"); }

    static JSONObject post(String url, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        OutputStream os = c.getOutputStream();
        os.write(body.getBytes("UTF-8"));
        os.close();
        int code = c.getResponseCode();
        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        if (is != null) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
            is.close();
        }
        String s = bo.toString("UTF-8");
        c.disconnect();
        if (s.trim().length() == 0) return new JSONObject().put("error", "http_" + code);
        try { return new JSONObject(s); }
        catch (Exception e) { return new JSONObject().put("error", "http_" + code); }
    }
}
