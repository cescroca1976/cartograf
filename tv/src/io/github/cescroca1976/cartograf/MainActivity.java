package io.github.cescroca1976.cartograf;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.speech.RecognizerIntent;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;

/**
 * Cartògraf per a Android TV / Chromecast amb Google TV.
 * Obre la mateixa web de GitHub Pages dins d'un WebView i hi afegeix el que el WebView no té:
 * veu (TextToSpeech), reconeixement de veu (micròfon del comandament), inici de sessió de Google
 * per a televisors (codi a google.com/device) i el botó «Enrere» del comandament.
 * El JavaScript de la web (js/tv.js) parla amb aquesta classe a través de l'objet «CartografTV».
 */
public class MainActivity extends Activity {
    static final String TAG = "CartografTV";
    static final String HOME = "https://cescroca1976.github.io/cartograf/";
    static final String HOST = "cescroca1976.github.io";
    static final int REQ_FILE = 1, REQ_SPEECH = 2;

    WebView web;
    Handler ui;
    SharedPreferences prefs;
    Speech speech;
    GoogleAuth auth;
    ValueCallback<Uri[]> fileCallback;
    String speechReq;
    long lastBack;
    boolean pageFailed;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        ui = new Handler(Looper.getMainLooper());
        prefs = getSharedPreferences("cartograf", MODE_PRIVATE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON | WindowManager.LayoutParams.FLAG_FULLSCREEN);

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0b1622"));
        setContentView(web);
        WebView.setWebContentsDebuggingEnabled(true);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setSupportMultipleWindows(true);
        s.setAllowFileAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " CartografTV/" + versionName());

        speech = new Speech(this);
        auth = new GoogleAuth(this);
        web.addJavascriptInterface(new Bridge(), "CartografTV");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setFocusable(true);
        web.requestFocus(View.FOCUS_DOWN);

        Uri data = getIntent() != null ? getIntent().getData() : null;
        web.loadUrl(data != null && HOST.equals(data.getHost()) ? data.toString() : HOME);
    }

    String versionName() {
        try { return getPackageManager().getPackageInfo(getPackageName(), 0).versionName; }
        catch (Exception e) { return "1"; }
    }

    // ---------- missatges cap a la web ----------
    void js(final String code) {
        ui.post(new Runnable() { public void run() { if (web != null) web.evaluateJavascript(code, null); } });
    }
    /** Respon una petició asíncrona de la web: window.__tvcb(id, dades). */
    void reply(String req, JSONObject data) {
        js("window.__tvcb && window.__tvcb(" + JSONObject.quote(req) + "," + data.toString() + ")");
    }
    void toast(final String msg) {
        ui.post(new Runnable() { public void run() { Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show(); } });
    }

    // ---------- comandament ----------
    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        int k = e.getKeyCode();
        if (k == KeyEvent.KEYCODE_BACK || k == KeyEvent.KEYCODE_ESCAPE) {
            if (e.getAction() == KeyEvent.ACTION_UP) onRemoteBack();
            return true;
        }
        if (k == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || k == KeyEvent.KEYCODE_MEDIA_PLAY || k == KeyEvent.KEYCODE_MEDIA_PAUSE) {
            if (e.getAction() == KeyEvent.ACTION_UP) js("window.__tvMedia && window.__tvMedia('playpause')");
            return true;
        }
        if (k == KeyEvent.KEYCODE_MEDIA_NEXT || k == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
            if (e.getAction() == KeyEvent.ACTION_UP) js("window.__tvMedia && window.__tvMedia('next')");
            return true;
        }
        if (k == KeyEvent.KEYCODE_MEDIA_PREVIOUS || k == KeyEvent.KEYCODE_MEDIA_REWIND) {
            if (e.getAction() == KeyEvent.ACTION_UP) js("window.__tvMedia && window.__tvMedia('prev')");
            return true;
        }
        if (k == KeyEvent.KEYCODE_SEARCH) {
            if (e.getAction() == KeyEvent.ACTION_UP) js("window.__tvMedia && window.__tvMedia('search')");
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    void onRemoteBack() {
        if (pageFailed) { finish(); return; }
        web.evaluateJavascript("window.__tvBack ? window.__tvBack() : false", new ValueCallback<String>() {
            public void onReceiveValue(String v) {
                if ("true".equals(v)) return;
                long now = System.currentTimeMillis();
                if (now - lastBack < 2500) { finish(); return; }
                lastBack = now;
                Toast.makeText(MainActivity.this, "Torna a prémer «Enrere» per sortir del Cartògraf", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        js("window.__tvMedia && window.__tvMedia('pause')");
        speech.stop();
    }

    @Override
    protected void onDestroy() {
        speech.shutdown();
        auth.cancel();
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }

    // ---------- fitxers i reconeixement de veu ----------
    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE) {
            Uri[] out = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    out = new Uri[data.getClipData().getItemCount()];
                    for (int i = 0; i < out.length; i++) out[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) out = new Uri[] { data.getData() };
            }
            if (fileCallback != null) fileCallback.onReceiveValue(out);
            fileCallback = null;
        } else if (req == REQ_SPEECH && speechReq != null) {
            JSONObject o = new JSONObject();
            try {
                ArrayList<String> r = data != null ? data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null;
                if (res == RESULT_OK && r != null && !r.isEmpty()) o.put("text", r.get(0));
                else o.put("error", "no-speech");
            } catch (Exception ignored) { }
            reply(speechReq, o);
            speechReq = null;
        }
    }

    void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            toast("Aquest televisor no té navegador per obrir: " + url);
        }
    }

    static boolean isOwn(Uri u) {
        return u != null && HOST.equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/cartograf");
    }

    // ---------- WebView ----------
    class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView v, String url) {
            Uri u = Uri.parse(url);
            if (isOwn(u) || "about".equals(u.getScheme()) || "blob".equals(u.getScheme()) || "data".equals(u.getScheme())) return false;
            openExternal(url);
            return true;
        }

        @Override
        public void onPageStarted(WebView v, String url, android.graphics.Bitmap icon) { pageFailed = false; }

        @Override
        public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
            if (req.isForMainFrame()) showOffline(String.valueOf(err.getDescription()));
        }

        @SuppressWarnings("deprecation")
        @Override
        public void onReceivedError(WebView v, int code, String desc, String url) {
            if (url != null && url.equals(v.getUrl())) showOffline(desc);
        }
    }

    void showOffline(String why) {
        pageFailed = true;
        String html = "<html><body style='background:#0b1622;color:#e9dfc6;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'>"
            + "<div style='text-align:center;max-width:70%'><h1 style='color:#d4a94e'>Cartògraf</h1>"
            + "<p style='font-size:22px'>No s'ha pogut obrir la web. Comprova que el Chromecast té connexió a internet.</p>"
            + "<p style='opacity:.6'>" + android.text.Html.escapeHtml(why == null ? "" : why) + "</p>"
            + "<button autofocus onclick=\"location.href='" + HOME + "'\" style='font-size:24px;padding:14px 34px;border-radius:30px;border:3px solid #d4a94e;background:#16283f;color:#fff'>Torna-ho a provar</button>"
            + "</div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    class Chrome extends WebChromeClient {
        @Override
        public boolean onConsoleMessage(ConsoleMessage m) {
            Log.d(TAG, m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
            return true;
        }

        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            try {
                Intent i = p.createIntent();
                i.addCategory(Intent.CATEGORY_OPENABLE);
                if (p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                startActivityForResult(i, REQ_FILE);
            } catch (Exception e) {
                fileCallback = null;
                cb.onReceiveValue(null);
                toast("Aquest televisor no té explorador de fitxers. Obre els documents des de ☁ Google Drive.");
            }
            return true;
        }

        /** window.open(): les adreces de fora del Cartògraf s'obren amb una altra app (si n'hi ha). */
        @Override
        public boolean onCreateWindow(WebView v, boolean dialog, boolean gesture, Message msg) {
            final WebView tmp = new WebView(MainActivity.this);
            tmp.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, String url) {
                    if (isOwn(Uri.parse(url))) web.loadUrl(url); else openExternal(url);
                    tmp.destroy();
                    return true;
                }
            });
            WebView.WebViewTransport t = (WebView.WebViewTransport) msg.obj;
            t.setWebView(tmp);
            msg.sendToTarget();
            return true;
        }
    }

    // ---------- pont amb el JavaScript ----------
    class Bridge {
        @JavascriptInterface public String version() { return versionName(); }

        // veu
        @JavascriptInterface public String ttsVoices() { return speech.voicesJson(); }
        @JavascriptInterface public void ttsSpeak(String id, String text, String lang, String voice, float rate) { speech.speak(id, text, lang, voice, rate); }
        @JavascriptInterface public void ttsStop() { speech.stop(); }

        // reconeixement de veu (micròfon del comandament)
        @JavascriptInterface public void listen(final String req, final String lang) {
            ui.post(new Runnable() { public void run() {
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                i.putExtra(RecognizerIntent.EXTRA_PROMPT, "Digues què vols buscar");
                try { speechReq = req; startActivityForResult(i, REQ_SPEECH); }
                catch (ActivityNotFoundException e) {
                    speechReq = null;
                    JSONObject o = new JSONObject();
                    try { o.put("error", "service-not-allowed"); } catch (Exception ignored) { }
                    reply(req, o);
                }
            } });
        }

        // inici de sessió de Google (flux per a televisors)
        @JavascriptInterface public void authToken(String req) { auth.token(req); }
        @JavascriptInterface public void authCancel() { auth.cancel(); }
        @JavascriptInterface public void authSignOut() { auth.signOut(); }
        @JavascriptInterface public boolean authConfigured() { return auth.configured(); }
        @JavascriptInterface public void authSetClient(String id, String secret) { auth.setClient(id, secret); }

        @JavascriptInterface public void openExternal(String url) { MainActivity.this.openExternal(url); }
        @JavascriptInterface public void exit() { ui.post(new Runnable() { public void run() { finish(); } }); }
    }
}
