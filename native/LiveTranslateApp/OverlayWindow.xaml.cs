using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;

namespace LiveTranslateApp;

public partial class OverlayWindow : Window
{
    private const int GWL_EXSTYLE = -20;
    private const int WS_EX_TRANSPARENT = 0x00000020;
    private const int WS_EX_TOOLWINDOW = 0x00000080;
    private const int MaxCharsPerChunk = 75;

    private bool _clickThrough = true;
    private bool _showBox = true;
    private bool _showOriginal = false;
    private double _fontSize = 24;
    private int _port = 3845;

    private CancellationTokenSource? _sseCts;
    private readonly Queue<(string es, string ko)> _queue = new();
    private readonly DispatcherTimer _queueTimer;
    private readonly DispatcherTimer _silenceTimer;
    private readonly DispatcherTimer _statusHideTimer;

    public event Action<bool>? ClickThroughChanged;

    public OverlayWindow()
    {
        InitializeComponent();

        var area = SystemParameters.WorkArea;
        Left = area.Left + Math.Max(0, (area.Width - Width) / 2);
        Top = Math.Max(area.Top, area.Bottom - Height - 28);

        _queueTimer = new DispatcherTimer();
        _queueTimer.Tick += (_, _) =>
        {
            _queueTimer.Stop();
            ProcessQueue();
        };

        _silenceTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(10) };
        _silenceTimer.Tick += (_, _) =>
        {
            _silenceTimer.Stop();
            if (!_clickThrough) return;
            CaptionBox.Visibility = Visibility.Collapsed;
            DraftText.Visibility = Visibility.Collapsed;
        };

        _statusHideTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        _statusHideTimer.Tick += (_, _) =>
        {
            _statusHideTimer.Stop();
            StatusPill.Visibility = Visibility.Collapsed;
        };
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        ApplyClickThroughStyle();
    }

    public void SetClickThrough(bool enabled)
    {
        _clickThrough = enabled;
        ApplyClickThroughStyle();

        if (enabled)
        {
            DragPill.Visibility = Visibility.Collapsed;
            RootBorder.BorderThickness = new Thickness(0);
            RootBorder.Background = Brushes.Transparent;
            if (string.IsNullOrEmpty(FinalEsText.Text) && string.IsNullOrEmpty(DraftText.Text))
            {
                CaptionBox.Visibility = Visibility.Collapsed;
            }
        }
        else
        {
            DragPill.Visibility = Visibility.Visible;
            RootBorder.BorderThickness = new Thickness(1.5);
            RootBorder.Background = new SolidColorBrush(Color.FromArgb(0x45, 0x0F, 0x17, 0x2A));
            if (string.IsNullOrEmpty(FinalEsText.Text))
            {
                FinalEsText.Text = "Vista previa de subtítulos (arrastra para ubicar)";
            }
            CaptionBox.Visibility = Visibility.Visible;
        }
    }

    public void SetAppearance(bool showBox, bool showOriginal, double fontSize)
    {
        _showBox = showBox;
        _showOriginal = showOriginal;
        _fontSize = Math.Clamp(fontSize, 20, 36);

        FinalEsText.FontSize = _fontSize;
        DraftText.FontSize = Math.Max(16, _fontSize - 4);
        CaptionBox.Background = _showBox
            ? new SolidColorBrush(Color.FromArgb(0x94, 0x08, 0x0C, 0x16))
            : Brushes.Transparent;

        FinalKoText.Visibility = _showOriginal && !string.IsNullOrWhiteSpace(FinalKoText.Text)
            ? Visibility.Visible
            : Visibility.Collapsed;
    }

    public void StartListening(int port)
    {
        StopListening();
        _port = port;
        _sseCts = new CancellationTokenSource();
        var token = _sseCts.Token;
        _ = Task.Run(() => ListenSseLoop(port, token), token);
    }

    public void StopListening()
    {
        try { _sseCts?.Cancel(); } catch { }
        _sseCts?.Dispose();
        _sseCts = null;
        Dispatcher.InvokeAsync(() =>
        {
            _queue.Clear();
            _queueTimer.Stop();
            _silenceTimer.Stop();
            FinalEsText.Text = string.Empty;
            FinalKoText.Text = string.Empty;
            DraftText.Text = string.Empty;
            DraftText.Visibility = Visibility.Collapsed;
            StatusPill.Visibility = Visibility.Collapsed;
            if (_clickThrough)
            {
                CaptionBox.Visibility = Visibility.Collapsed;
            }
        });
    }

    private async Task ListenSseLoop(int port, CancellationToken token)
    {
        using var client = new HttpClient { Timeout = Timeout.InfiniteTimeSpan };
        string url = $"http://127.0.0.1:{port}/events";

        while (!token.IsCancellationRequested)
        {
            try
            {
                using var resp = await client.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, token);
                resp.EnsureSuccessStatusCode();
                await using var stream = await resp.Content.ReadAsStreamAsync(token);
                using var reader = new StreamReader(stream);

                string eventName = "message";
                while (!token.IsCancellationRequested)
                {
                    string? line = await reader.ReadLineAsync(token);
                    if (line == null) break;

                    if (line.StartsWith("event:", StringComparison.Ordinal))
                    {
                        eventName = line[6..].Trim();
                    }
                    else if (line.StartsWith("data:", StringComparison.Ordinal))
                    {
                        string data = line[5..].Trim();
                        HandleSseEvent(eventName, data);
                    }
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                await Task.Delay(1200, token).ConfigureAwait(false);
            }
        }
    }

    private void HandleSseEvent(string eventName, string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;

            if (eventName == "subtitle")
            {
                string es = root.TryGetProperty("es", out var esEl) ? esEl.GetString() ?? "" : "";
                string ko = root.TryGetProperty("ko", out var koEl) ? koEl.GetString() ?? "" : "";
                Dispatcher.InvokeAsync(() => EnqueueSubtitle(es, ko));
            }
            else if (eventName == "draft")
            {
                string es = root.TryGetProperty("es", out var esEl) ? esEl.GetString() ?? "" : "";
                string ko = root.TryGetProperty("ko", out var koEl) ? koEl.GetString() ?? "" : "";
                Dispatcher.InvokeAsync(() => RenderDraft(es, ko));
            }
            else if (eventName == "status")
            {
                string txt = root.TryGetProperty("text", out var txtEl) ? txtEl.GetString() ?? "" : "";
                Dispatcher.InvokeAsync(() => ShowStatus(txt));
            }
        }
        catch { }
    }

    private void ShowStatus(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return;
        StatusText.Text = text;
        StatusPill.Visibility = Visibility.Visible;
        _statusHideTimer.Stop();

        string lower = text.ToLowerInvariant();
        if (!lower.Contains("conectando") && !lower.Contains("reconect"))
        {
            _statusHideTimer.Start();
        }
    }

    private void RenderDraft(string es, string ko)
    {
        string display = !string.IsNullOrWhiteSpace(es) ? es : (_showOriginal ? ko : "");
        if (string.IsNullOrWhiteSpace(display))
        {
            DraftText.Text = string.Empty;
            DraftText.Visibility = Visibility.Collapsed;
            return;
        }
        _silenceTimer.Stop();
        DraftText.Text = display;
        DraftText.Visibility = Visibility.Visible;
        CaptionBox.Visibility = Visibility.Visible;
        _silenceTimer.Start();
    }

    private void EnqueueSubtitle(string es, string ko)
    {
        var chunks = SplitChunks(es, MaxCharsPerChunk);
        if (chunks.Count == 0) return;

        DraftText.Text = string.Empty;
        DraftText.Visibility = Visibility.Collapsed;
        _queue.Clear();
        _queueTimer.Stop();

        for (int i = 0; i < chunks.Count && i < 2; i++)
        {
            _queue.Enqueue((chunks[i], i == 0 ? ko : ""));
        }
        ProcessQueue();
    }

    private void ProcessQueue()
    {
        if (_queue.Count == 0)
        {
            _silenceTimer.Stop();
            _silenceTimer.Start();
            return;
        }

        var (es, ko) = _queue.Dequeue();
        _silenceTimer.Stop();
        FinalEsText.Text = es;
        FinalKoText.Text = ko;
        FinalKoText.Visibility = _showOriginal && !string.IsNullOrWhiteSpace(ko)
            ? Visibility.Visible
            : Visibility.Collapsed;
        CaptionBox.Visibility = Visibility.Visible;

        int displayMs = _queue.Count > 0
            ? Math.Clamp(es.Length * 22, 1200, 1800)
            : Math.Clamp(es.Length * 30, 1500, 2600);

        _queueTimer.Interval = TimeSpan.FromMilliseconds(displayMs);
        _queueTimer.Start();
    }

    private static List<string> SplitChunks(string text, int maxChars)
    {
        var cleaned = string.Join(' ', (text ?? "").Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        var chunks = new List<string>();
        if (string.IsNullOrEmpty(cleaned)) return chunks;
        if (cleaned.Length <= maxChars)
        {
            chunks.Add(cleaned);
            return chunks;
        }

        var remaining = cleaned;
        while (remaining.Length > maxChars)
        {
            int cut = remaining.LastIndexOf(' ', maxChars);
            if (cut <= maxChars / 3) cut = maxChars;
            chunks.Add(remaining[..cut].Trim());
            remaining = remaining[cut..].Trim();
        }
        if (!string.IsNullOrEmpty(remaining)) chunks.Add(remaining);
        return chunks;
    }

    private void RootBorder_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (!_clickThrough && e.ButtonState == MouseButtonState.Pressed)
        {
            try { DragMove(); } catch { }
        }
    }

    private void LockHereBtn_Click(object sender, RoutedEventArgs e)
    {
        SetClickThrough(true);
        ClickThroughChanged?.Invoke(true);
    }

    private void ApplyClickThroughStyle()
    {
        IntPtr hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd == IntPtr.Zero) return;

        nint exStyle = GetWindowLongPtrCompat(hwnd, GWL_EXSTYLE);
        exStyle |= WS_EX_TOOLWINDOW;
        if (_clickThrough)
            exStyle |= WS_EX_TRANSPARENT;
        else
            exStyle &= ~WS_EX_TRANSPARENT;

        SetWindowLongPtrCompat(hwnd, GWL_EXSTYLE, exStyle);
    }

    private static nint GetWindowLongPtrCompat(IntPtr hWnd, int nIndex) =>
        IntPtr.Size == 8 ? GetWindowLongPtr64(hWnd, nIndex) : GetWindowLong32(hWnd, nIndex);

    private static nint SetWindowLongPtrCompat(IntPtr hWnd, int nIndex, nint dwNewLong) =>
        IntPtr.Size == 8 ? SetWindowLongPtr64(hWnd, nIndex, dwNewLong) : SetWindowLong32(hWnd, nIndex, dwNewLong);

    [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
    private static extern nint GetWindowLong32(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
    private static extern nint GetWindowLongPtr64(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLong")]
    private static extern nint SetWindowLong32(IntPtr hWnd, int nIndex, nint dwNewLong);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
    private static extern nint SetWindowLongPtr64(IntPtr hWnd, int nIndex, nint dwNewLong);
}
