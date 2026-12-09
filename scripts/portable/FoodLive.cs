using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Net.Security;
using System.Security;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;
using System.Text;
using System.Threading;

internal static class FoodLive
{
    private const int Port = 4180;
    private const int LanPort = 4443;
    private const string Address = "http://127.0.0.1:4180/";
    private static readonly string Site = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");

    private static void Main(string[] args)
    {
        Console.Title = "FoodLive";
        if (!File.Exists(Path.Combine(Site, "index.html")))
        {
            Console.WriteLine("Extraia todo o ZIP e abra FoodLive.exe na pasta extraída.");
            Console.ReadLine();
            return;
        }

        bool lan = Array.IndexOf(args, "--lan") >= 0;
        var listener = new TcpListener(IPAddress.Loopback, Port);
        try
        {
            listener.Start();
        }
        catch (SocketException)
        {
            try
            {
                using (var client = new WebClient())
                {
                    if (!lan && client.DownloadString(Address + ".foodlive-ready") == "FoodLive portátil")
                    {
                        if (Array.IndexOf(args, "--no-browser") < 0) OpenBrowser();
                        return;
                    }
                }
            }
            catch (WebException) { }
            Console.Error.WriteLine("A porta 4180 está ocupada. Feche o programa que a está usando e abra o FoodLive novamente.");
            Environment.ExitCode = 1;
            return;
        }

        if (lan)
        {
            try { StartLan(args); }
            catch (Exception error)
            {
                listener.Stop();
                Console.Error.WriteLine("Não foi possível iniciar a rede local: " + error.Message);
                Environment.ExitCode = 1;
                return;
            }
        }

        Console.WriteLine("FoodLive disponível em " + Address);
        Console.WriteLine("Mantenha esta janela aberta enquanto estiver usando o aplicativo.");
        if (Array.IndexOf(args, "--no-browser") < 0) OpenBrowser();
        Listen(listener, "127.0.0.1:4180", null);
    }

    private static string Option(string[] args, string name)
    {
        int index = Array.IndexOf(args, name);
        if (index < 0 || index + 1 >= args.Length || args[index + 1].StartsWith("--"))
            throw new ArgumentException("Informe " + name + ".");
        return args[index + 1];
    }

    private static void StartLan(string[] args)
    {
        IPAddress ip;
        if (!IPAddress.TryParse(Option(args, "--ip"), out ip) || ip.AddressFamily != AddressFamily.InterNetwork)
            throw new ArgumentException("Informe o IPv4 privado do PC do caixa.");
        byte[] address = ip.GetAddressBytes();
        if (address[0] != 10 && !(address[0] == 172 && address[1] >= 16 && address[1] <= 31) && !(address[0] == 192 && address[1] == 168))
            throw new ArgumentException("Use um endereço IPv4 privado da rede do cliente.");

        string hostname = Option(args, "--host").ToLowerInvariant();
        if (Uri.CheckHostName(hostname) != UriHostNameType.Dns || !hostname.Contains("."))
            throw new ArgumentException("Use o nome DNS do certificado HTTPS.");
        string restaurant = Option(args, "--restaurante");
        if (!Regex.IsMatch(restaurant, @"\A[a-z0-9]+(-[a-z0-9]+)*\z"))
            throw new ArgumentException("Informe o identificador do restaurante.");
        string pfx = Option(args, "--pfx");
        X509Certificate2 certificate;
        using (var password = new SecureString())
        {
            Console.Write("Senha do certificado HTTPS PFX (Enter se vazio): ");
            ConsoleKeyInfo key;
            while ((key = Console.ReadKey(true)).Key != ConsoleKey.Enter)
            {
                if (key.Key == ConsoleKey.Backspace && password.Length > 0) password.RemoveAt(password.Length - 1);
                else if (!char.IsControl(key.KeyChar)) password.AppendChar(key.KeyChar);
            }
            Console.WriteLine();
            certificate = new X509Certificate2(pfx, password, X509KeyStorageFlags.DefaultKeySet);
        }
        if (!certificate.HasPrivateKey || certificate.NotBefore > DateTime.Now || certificate.NotAfter <= DateTime.Now)
            throw new ArgumentException("O certificado HTTPS está sem chave privada ou fora da validade.");

        var listener = new TcpListener(ip, LanPort);
        listener.Start();
        string host = hostname + ":" + LanPort;
        Console.WriteLine("Equipe no Wi-Fi do restaurante: https://" + host + "/r/" + restaurant);
        Console.WriteLine("Use o nome DNS com certificado confiável no celular e mantenha esta janela aberta.");
        var thread = new Thread(() => Listen(listener, host, certificate)) { IsBackground = true };
        thread.Start();
    }

    private static void Listen(TcpListener listener, string host, X509Certificate2 certificate)
    {
        while (true)
        {
            TcpClient connection = listener.AcceptTcpClient();
            ThreadPool.QueueUserWorkItem(_ => Serve(connection, host, certificate));
        }
    }

    private static void OpenBrowser()
    {
        try { Process.Start(new ProcessStartInfo(Address) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception) { Console.WriteLine("Abra " + Address + " no navegador."); }
    }

    private static string ReadLine(Stream stream, int limit)
    {
        using (var line = new MemoryStream())
        {
            for (int i = 0; i < limit; i++)
            {
                int next = stream.ReadByte();
                if (next < 0) throw new IOException();
                if (next == 10) return Encoding.ASCII.GetString(line.ToArray()).TrimEnd('\r');
                line.WriteByte((byte)next);
            }
        }
        throw new IOException("Requisição longa demais.");
    }

    private static void Serve(TcpClient connection, string expectedHost, X509Certificate2 certificate)
    {
        using (connection)
        try
        {
            connection.ReceiveTimeout = 5000;
            connection.SendTimeout = 5000;
            using (var network = connection.GetStream())
            using (var tls = certificate == null ? null : new SslStream(network, true))
            {
                if (tls != null) tls.AuthenticateAsServer(certificate, false, SslProtocols.Tls12, false);
                Stream stream = tls == null ? (Stream)network : tls;
                string[] request = ReadLine(stream, 4096).Split(' ');
                string host = "";
                for (int i = 0; i < 64; i++)
                {
                    string line = ReadLine(stream, 4096);
                    if (line.Length == 0) break;
                    if (line.StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) host = line.Substring(5).Trim();
                    if (i == 63) throw new IOException("Cabeçalhos demais.");
                }
                if (request.Length != 3 || !string.Equals(host, expectedHost, StringComparison.OrdinalIgnoreCase))
                {
                    Respond(stream, "400 Bad Request", "text/plain", new byte[0], false, false);
                    return;
                }

                bool head = request[0] == "HEAD";
                if (request[0] != "GET" && !head)
                {
                    Respond(stream, "405 Method Not Allowed", "text/plain", new byte[0], false, false);
                    return;
                }
                string path = request[1].Split('?')[0];
                if (path == "/.foodlive-ready")
                {
                    Respond(stream, "200 OK", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("FoodLive portátil"), head, false);
                    return;
                }
                bool route = path == "/" || path == "/plataforma" || path == "/plataforma/"
                    || path == "/apresentacao" || path == "/apresentacao/"
                    || path == "/termos" || path == "/privacidade"
                    || System.Text.RegularExpressions.Regex.IsMatch(path, @"\A/r/[a-z0-9-]+/?\z");
                bool asset = System.Text.RegularExpressions.Regex.IsMatch(path, @"\A/assets/[a-zA-Z0-9_.-]+\.(js|css)\z");
                bool publicFile = path == "/sw.js" || path == "/manifest.webmanifest" || path == "/foodlive-mark.svg"
                    || path == "/icon-192.png" || path == "/icon-512.png" || Regex.IsMatch(path, @"\A/login-carousel/[0-9]+\.jpg\z");
                if (!route && !asset && !publicFile)
                {
                    Respond(stream, "404 Not Found", "text/plain", new byte[0], head, false);
                    return;
                }
                string file = Path.Combine(Site, route ? "index.html" : path.Substring(1));
                if (!File.Exists(file))
                {
                    Respond(stream, "404 Not Found", "text/plain", new byte[0], head, false);
                    return;
                }
                Respond(stream, "200 OK", MimeType(file), File.ReadAllBytes(file), head, asset);
            }
        }
        catch (IOException) { }
        catch (SocketException) { }
        catch (AuthenticationException) { }
    }

    private static string MimeType(string file)
    {
        switch (Path.GetExtension(file))
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".png": return "image/png";
            case ".jpg": return "image/jpeg";
            case ".svg": return "image/svg+xml";
            case ".webmanifest": return "application/manifest+json";
            default: return "application/octet-stream";
        }
    }

    private static void Respond(Stream stream, string status, string type, byte[] data, bool head, bool cache)
    {
        string headers = "HTTP/1.1 " + status + "\r\nContent-Type: " + type
            + "\r\nContent-Length: " + data.Length
            + "\r\nCache-Control: " + (cache ? "public, max-age=31536000, immutable" : "no-cache")
            + "\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
        byte[] encoded = Encoding.ASCII.GetBytes(headers);
        stream.Write(encoded, 0, encoded.Length);
        if (!head) stream.Write(data, 0, data.Length);
    }
}
