using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace NarvaloApp;

internal static class Program
{
    [STAThread]
    static void Main()
    {
        ApplicationConfiguration.Initialize();
        string baseDir = AppContext.BaseDirectory;
        string serverExe = Path.Combine(baseDir, "server", "NarvaloServer.exe");
        int port = 8765;
        while (port < 8800 && !PortFree(port)) port++;
        Process server = null;
        if (!Healthy(port))
        {
            if (!File.Exists(serverExe))
            {
                MessageBox.Show("Le composant serveur est introuvable :\n" + serverExe, "Narvalo Dashboard", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            var psi = new ProcessStartInfo(serverExe)
            {
                WorkingDirectory = Path.GetDirectoryName(serverExe),
                UseShellExecute = false,
                CreateNoWindow = true,
                Arguments = "--port " + port,
            };
            psi.Environment["NARVALO_EMBED"] = "1";
            server = Process.Start(psi);
            var end = DateTime.UtcNow.AddSeconds(75);
            while (DateTime.UtcNow < end && !Healthy(port)) Thread.Sleep(400);
            if (server.HasExited || !Healthy(port))
            {
                MessageBox.Show("Le serveur local n'a pas démarré (port occupé ?).\nConsultez le journal data/app.log du dossier de l'application.", "Narvalo Dashboard", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
        }
        try
        {
            Application.Run(new MainForm(server, port));
        }
        finally
        {
            if (server != null && !server.HasExited)
            {
                try { server.Kill(true); } catch { }
            }
        }
    }

    // La fenêtre ouvre http://localhost, qui peut désigner 127.0.0.1 ou ::1 : le port doit être libre sur les deux.
    // La liste des écoutes couvre aussi 0.0.0.0 et [::], que Windows laisse coexister avec une adresse précise.
    static bool PortFree(int port) =>
        !IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Any(e => e.Port == port)
        && CanBind(IPAddress.Loopback, port) && (!Socket.OSSupportsIPv6 || CanBind(IPAddress.IPv6Loopback, port));

    static bool CanBind(IPAddress address, int port)
    {
        try
        {
            var l = new TcpListener(address, port) { ExclusiveAddressUse = true };
            l.Start(); l.Stop();
            return true;
        }
        catch (SocketException e) when (address.AddressFamily == AddressFamily.InterNetworkV6
            && e.SocketErrorCode is SocketError.AddressFamilyNotSupported or SocketError.AddressNotAvailable) { return true; }
        catch { return false; }
    }

    static bool Healthy(int port)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) };
            var r = http.GetAsync($"http://127.0.0.1:{port}/api/health").GetAwaiter().GetResult();
            return r.IsSuccessStatusCode;
        }
        catch { return false; }
    }
}
