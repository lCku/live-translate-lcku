using System;
using System.Windows;

namespace LiveTranslateApp;

public partial class App : Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        ShutdownMode = ShutdownMode.OnMainWindowClose;

        var overlay = new OverlayWindow();
        var control = new ControlWindow(overlay);
        MainWindow = control;

        overlay.Show();
        control.Show();
    }
}
