using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Media;

namespace LiveTranslateApp;

public partial class ControlWindow : Window
{
    private sealed record LangOption(string Code, string Name, string Label)
    {
        public override string ToString() => Label;
    }

    private sealed record SimpleOption(string Value, string Label)
    {
        public override string ToString() => Label;
    }

    private readonly OverlayWindow _overlay;
    private readonly string _repoRoot;
    private readonly string _envPath;
    private readonly string _wasapiExePath;
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(3) };

    private Process? _nodeProcess;
    private int _overlayPort = 3845;
    private bool _hasSavedApiKey = false;
    private bool _isReady = false;

    private readonly List<LangOption> _sourceLangs = new()
    {
        new("ko-KR", "Korean", "Coreano (ko-KR)"),
        new("ja-JP", "Japanese", "Japonés (ja-JP)"),
        new("en-US", "English", "Inglés (en-US)"),
        new("zh-CN", "Chinese", "Chino Mandarín (zh-CN)"),
        new("es-ES", "Spanish", "Español (es-ES)")
    };

    private readonly List<SimpleOption> _targetLangs = new()
    {
        new("español", "Español"),
        new("English", "Inglés (English)"),
        new("Português", "Portugués")
    };

    private readonly List<SimpleOption> _presets = new()
    {
        new("none", "General (Sin glosario)"),
        new("lostark", "Lost Ark (43 términos)"),
        new("loaon", "LOA ON / Showcase (77+ términos)")
    };

    private readonly List<SimpleOption> _audioModes = new()
    {
        new("wasapi", "Audio directo de Windows (WASAPI, sin cables)"),
        new("dshow", "VB-Cable / DirectShow (Streaming)")
    };

    public ControlWindow(OverlayWindow overlay)
    {
        InitializeComponent();
        _overlay = overlay;
        _overlay.ClickThroughChanged += locked =>
        {
            Dispatcher.InvokeAsync(() =>
            {
                LockClickThroughCheck.IsChecked = locked;
                MoveOverlayBtn.Content = locked ? "Mover / Ubicar Subtítulos" : "Bloquear Subtítulos";
            });
        };

        _repoRoot = ResolveRepoRoot();
        _envPath = Path.Combine(_repoRoot, ".env");
        _wasapiExePath = Path.Combine(_repoRoot, "native", "WasapiCapture", "bin", "Release", "net8.0-windows", "WasapiCapture.exe");

        AudioModeCombo.ItemsSource = _audioModes;
        SourceLangCombo.ItemsSource = _sourceLangs;
        TargetLangCombo.ItemsSource = _targetLangs;
        PresetCombo.ItemsSource = _presets;

        LoadEnvIntoUi();
        RefreshAudioDevices();
        _isReady = true;
        ApplyOverlayAppearance();
    }

    protected override void OnClosed(EventArgs e)
    {
        StopEngine();
        _overlay.StopListening();
        _overlay.Close();
        _http.Dispose();
        base.OnClosed(e);
    }

    private static string ResolveRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "index.js")) &&
                File.Exists(Path.Combine(dir.FullName, "package.json")))
            {
                return dir.FullName;
            }
            dir = dir.Parent;
        }
        return Environment.CurrentDirectory;
    }

    private Dictionary<string, string> ReadEnvMap()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (!File.Exists(_envPath)) return map;

        foreach (var rawLine in File.ReadAllLines(_envPath, Encoding.UTF8))
        {
            var line = rawLine.Trim();
            if (string.IsNullOrEmpty(line) || line.StartsWith('#')) continue;
            int eq = line.IndexOf('=');
            if (eq <= 0) continue;
            string k = line[..eq].Trim();
            string v = line[(eq + 1)..].Trim();
            map[k] = v;
        }
        return map;
    }

    private void LoadEnvIntoUi()
    {
        var map = ReadEnvMap();

        if (map.TryGetValue("OVERLAY_PORT", out var portStr) && int.TryParse(portStr, out int p) && p > 0)
            _overlayPort = p;

        if (map.TryGetValue("GEMINI_API_KEY", out var apiKey) && !string.IsNullOrWhiteSpace(apiKey) && !apiKey.StartsWith("your_", StringComparison.OrdinalIgnoreCase))
        {
            _hasSavedApiKey = true;
            ApiKeyHint.Text = "API Key detectada en .env (deja vacío para conservarla).";
        }
        else
        {
            _hasSavedApiKey = false;
            ApiKeyHint.Text = "Pega tu Gemini API Key gratuita de Google AI Studio.";
        }

        string audioMode = map.TryGetValue("AUDIO_MODE", out var am) && am.Equals("dshow", StringComparison.OrdinalIgnoreCase) ? "dshow" : "wasapi";
        AudioModeCombo.SelectedIndex = audioMode == "dshow" ? 1 : 0;

        string sourceLang = map.TryGetValue("SOURCE_LANG", out var sl) ? sl : "ko-KR";
        int srcIdx = _sourceLangs.FindIndex(x => x.Code.Equals(sourceLang, StringComparison.OrdinalIgnoreCase));
        SourceLangCombo.SelectedIndex = srcIdx >= 0 ? srcIdx : 0;

        string targetLang = map.TryGetValue("TARGET_LANG_NAME", out var tl) ? tl : "español";
        int dstIdx = _targetLangs.FindIndex(x => x.Value.Equals(targetLang, StringComparison.OrdinalIgnoreCase));
        TargetLangCombo.SelectedIndex = dstIdx >= 0 ? dstIdx : 0;

        string preset = map.TryGetValue("CUSTOM_VOCAB_PRESET", out var pr) ? pr : "none";
        int prIdx = _presets.FindIndex(x => x.Value.Equals(preset, StringComparison.OrdinalIgnoreCase));
        PresetCombo.SelectedIndex = prIdx >= 0 ? prIdx : 0;

        LiveDraftCheck.IsChecked = map.TryGetValue("LIVE_DRAFT", out var ld) && ld.Equals("true", StringComparison.OrdinalIgnoreCase);
    }

    private void RefreshAudioDevices()
    {
        var mode = (AudioModeCombo.SelectedItem as SimpleOption)?.Value ?? "wasapi";
        var items = new List<SimpleOption>();

        if (mode == "dshow")
        {
            var env = ReadEnvMap();
            string currentDshow = env.TryGetValue("AUDIO_DEVICE", out var ad) && !string.IsNullOrWhiteSpace(ad)
                ? ad
                : "CABLE Output (VB-Audio Virtual Cable)";
            items.Add(new SimpleOption(currentDshow, currentDshow));
            AudioDeviceCombo.ItemsSource = items;
            AudioDeviceCombo.SelectedIndex = 0;
            return;
        }

        items.Add(new SimpleOption("", "Predeterminado de Windows (automático)"));
        if (File.Exists(_wasapiExePath))
        {
            try
            {
                var psi = new ProcessStartInfo(_wasapiExePath, "--list")
                {
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    StandardOutputEncoding = Encoding.UTF8
                };
                using var proc = Process.Start(psi);
                if (proc != null)
                {
                    string json = proc.StandardOutput.ReadToEnd();
                    proc.WaitForExit(3000);
                    using var doc = JsonDocument.Parse(json);
                    if (doc.RootElement.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var el in doc.RootElement.EnumerateArray())
                        {
                            string id = el.GetProperty("id").GetString() ?? "";
                            string name = el.GetProperty("name").GetString() ?? id;
                            bool isDef = el.TryGetProperty("isDefault", out var d) && d.GetBoolean();
                            items.Add(new SimpleOption(id, isDef ? $"★ {name}" : name));
                        }
                    }
                }
            }
            catch { }
        }

        AudioDeviceCombo.ItemsSource = items;
        var savedMap = ReadEnvMap();
        string savedId = savedMap.TryGetValue("WASAPI_DEVICE_ID", out var wid) ? wid : "";
        int idx = items.FindIndex(x => x.Value.Equals(savedId, StringComparison.OrdinalIgnoreCase));
        AudioDeviceCombo.SelectedIndex = idx >= 0 ? idx : 0;
    }

    private void SaveEnvFromUi()
    {
        string templatePath = File.Exists(_envPath) ? _envPath : Path.Combine(_repoRoot, ".env.example");
        var lines = File.Exists(templatePath)
            ? new List<string>(File.ReadAllLines(templatePath, Encoding.UTF8))
            : new List<string>();

        var src = SourceLangCombo.SelectedItem as LangOption ?? _sourceLangs[0];
        var dst = TargetLangCombo.SelectedItem as SimpleOption ?? _targetLangs[0];
        var preset = PresetCombo.SelectedItem as SimpleOption ?? _presets[0];
        var mode = AudioModeCombo.SelectedItem as SimpleOption ?? _audioModes[0];
        var dev = AudioDeviceCombo.SelectedItem as SimpleOption;
        string liveDraftStr = LiveDraftCheck.IsChecked == true ? "true" : "false";

        var updates = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["AUDIO_MODE"] = mode.Value,
            ["SOURCE_LANG"] = src.Code,
            ["SOURCE_LANG_NAME"] = src.Name,
            ["TARGET_LANG_NAME"] = dst.Value,
            ["CUSTOM_VOCAB_PRESET"] = preset.Value,
            ["LIVE_DRAFT"] = liveDraftStr
        };

        if (mode.Value == "wasapi")
            updates["WASAPI_DEVICE_ID"] = dev?.Value ?? "";
        else if (!string.IsNullOrWhiteSpace(dev?.Value))
            updates["AUDIO_DEVICE"] = dev.Value;

        string typedKey = ApiKeyBox.Password.Trim();
        if (!string.IsNullOrEmpty(typedKey))
        {
            updates["GEMINI_API_KEY"] = typedKey;
            _hasSavedApiKey = true;
            ApiKeyBox.Password = string.Empty;
            ApiKeyHint.Text = "API Key guardada localmente en .env.";
        }

        var written = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 0; i < lines.Count; i++)
        {
            var trimmed = lines[i].Trim();
            if (string.IsNullOrEmpty(trimmed) || trimmed.StartsWith('#')) continue;
            int eq = trimmed.IndexOf('=');
            if (eq <= 0) continue;
            string k = trimmed[..eq].Trim();
            if (updates.TryGetValue(k, out var newVal))
            {
                lines[i] = $"{k}={newVal}";
                written.Add(k);
            }
        }
        foreach (var kv in updates)
        {
            if (!written.Contains(kv.Key))
                lines.Add($"{kv.Key}={kv.Value}");
        }

        File.WriteAllLines(_envPath, lines, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
    }

    private async void SaveApplyBtn_Click(object sender, RoutedEventArgs e)
    {
        SaveEnvFromUi();
        AppendLog("[APP] Configuración guardada en .env.");

        if (_nodeProcess is { HasExited: false })
        {
            var src = SourceLangCombo.SelectedItem as LangOption ?? _sourceLangs[0];
            var dst = TargetLangCombo.SelectedItem as SimpleOption ?? _targetLangs[0];
            var preset = PresetCombo.SelectedItem as SimpleOption ?? _presets[0];
            bool liveDraft = LiveDraftCheck.IsChecked == true;

            try
            {
                var payload = JsonSerializer.Serialize(new
                {
                    sourceLang = src.Code,
                    sourceLangName = src.Name,
                    targetLangName = dst.Value,
                    customVocabPreset = preset.Value,
                    liveDraft
                });
                using var content = new StringContent(payload, Encoding.UTF8, "application/json");
                var resp = await _http.PostAsync($"http://127.0.0.1:{_overlayPort}/config", content);
                AppendLog(resp.IsSuccessStatusCode
                    ? "[APP] Idioma/glosario aplicado en caliente."
                    : "[APP] Reinicia (Apagar -> Encender) si cambiaste audio o API Key.");
            }
            catch
            {
                AppendLog("[APP] Cambios guardados. Apaga y enciende si cambiaste audio o API Key.");
            }
        }
    }

    private void ToggleEngineBtn_Click(object sender, RoutedEventArgs e)
    {
        if (_nodeProcess is { HasExited: false })
        {
            StopEngine();
        }
        else
        {
            SaveEnvFromUi();
            if (!_hasSavedApiKey && string.IsNullOrWhiteSpace(ApiKeyBox.Password))
            {
                MessageBox.Show("Ingresa primero tu Gemini API Key y haz clic en Guardar y Aplicar.", "Falta API Key", MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            StartEngine();
        }
    }

    private void StartEngine()
    {
        try
        {
            var psi = new ProcessStartInfo("node", "index.js")
            {
                WorkingDirectory = _repoRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            };

            _nodeProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };
            _nodeProcess.OutputDataReceived += (_, args) =>
            {
                if (!string.IsNullOrWhiteSpace(args.Data))
                    Dispatcher.InvokeAsync(() => AppendLog(args.Data));
            };
            _nodeProcess.ErrorDataReceived += (_, args) =>
            {
                if (!string.IsNullOrWhiteSpace(args.Data))
                    Dispatcher.InvokeAsync(() => AppendLog(args.Data));
            };
            _nodeProcess.Exited += (_, _) =>
            {
                Dispatcher.InvokeAsync(() =>
                {
                    SetRunningUi(false);
                    _overlay.StopListening();
                    AppendLog("[APP] Motor detenido.");
                });
            };

            _nodeProcess.Start();
            _nodeProcess.BeginOutputReadLine();
            _nodeProcess.BeginErrorReadLine();

            SetRunningUi(true);
            _overlay.StartListening(_overlayPort);
            AppendLog("[APP] Motor iniciado...");
        }
        catch (Exception ex)
        {
            AppendLog($"[ERROR] No se pudo iniciar Node.js: {ex.Message}");
            SetRunningUi(false);
        }
    }

    private void StopEngine()
    {
        if (_nodeProcess == null) return;
        try
        {
            if (!_nodeProcess.HasExited)
                _nodeProcess.Kill(entireProcessTree: true);
        }
        catch { }
        finally
        {
            _nodeProcess.Dispose();
            _nodeProcess = null;
            SetRunningUi(false);
            _overlay.StopListening();
        }
    }

    private void SetRunningUi(bool running)
    {
        if (running)
        {
            ToggleEngineBtn.Content = "Apagar";
            ToggleEngineBtn.Background = new SolidColorBrush(Color.FromRgb(0xDC, 0x26, 0x26));
            StatusDot.Fill = new SolidColorBrush(Color.FromRgb(0x22, 0xC5, 0x5E));
            StatusLabel.Text = $"Activo (127.0.0.1:{_overlayPort})";
        }
        else
        {
            ToggleEngineBtn.Content = "Encender";
            ToggleEngineBtn.Background = new SolidColorBrush(Color.FromRgb(0x16, 0xA3, 0x4A));
            StatusDot.Fill = new SolidColorBrush(Color.FromRgb(0x64, 0x74, 0x8B));
            StatusLabel.Text = "Apagado";
        }
    }

    private void AppendLog(string line)
    {
        if (LogBox.LineCount > 120)
        {
            LogBox.Text = string.Empty;
        }
        LogBox.AppendText(line + Environment.NewLine);
        LogBox.ScrollToEnd();
    }

    private void AudioModeCombo_SelectionChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        if (_isReady) RefreshAudioDevices();
    }

    private void RefreshDevicesBtn_Click(object sender, RoutedEventArgs e) => RefreshAudioDevices();

    private void OverlayOptionChanged(object sender, RoutedEventArgs e) => ApplyOverlayAppearance();

    private void FontSizeSlider_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e) => ApplyOverlayAppearance();

    private void ApplyOverlayAppearance()
    {
        if (!_isReady) return;
        bool show = ShowOverlayCheck.IsChecked == true;
        if (show && !_overlay.IsVisible) _overlay.Show();
        else if (!show && _overlay.IsVisible) _overlay.Hide();

        bool locked = LockClickThroughCheck.IsChecked == true;
        _overlay.SetClickThrough(locked);
        MoveOverlayBtn.Content = locked ? "Mover / Ubicar Subtítulos" : "Bloquear Subtítulos";
        _overlay.SetAppearance(
            ShowBoxCheck.IsChecked == true,
            ShowOriginalCheck.IsChecked == true,
            FontSizeSlider.Value);
    }

    private void MoveOverlayBtn_Click(object sender, RoutedEventArgs e)
    {
        ShowOverlayCheck.IsChecked = true;
        LockClickThroughCheck.IsChecked = !(LockClickThroughCheck.IsChecked == true);
    }

    private void CopyObsUrlBtn_Click(object sender, RoutedEventArgs e)
    {
        string url = $"http://127.0.0.1:{_overlayPort}/?lines=2";
        Clipboard.SetText(url);
        AppendLog($"[OBS] URL copiada: {url}");
    }
}
