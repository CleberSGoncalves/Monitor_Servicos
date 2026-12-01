using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;

namespace WinServiceFleetAgent.Core
{
    public class FmaLiveSnapshot
    {
        public string Payload { get; set; } = "";
        public int EmuCount { get; set; }
        public string EmuLastFile { get; set; } = "";
        public string EmuLastTimestamp { get; set; } = "";
        public bool FoundLog { get; set; }
    }

    /// <summary>
    /// Coletor passivo e read-only dos últimos 128 KB do fma.log + pasta D:\MediaDNA_V2\Data\emu.
    /// Zero impacto de CPU/I/O (<5ms), compatível com FileShare.ReadWrite | FileShare.Delete.
    /// </summary>
    public static class FmaLogCollector
    {
        private static readonly string[] CandidateLogPaths = new[]
        {
            @"D:\MediaDNA_V2\Applications\DTVCapture64\FastMatchingSvc\fma.log",
            @"D:\MediaDNA_V2\Applications\DTVCapture64\FastMachingSvc\fma.log",
            @"C:\MediaDNA_V2\Applications\DTVCapture64\FastMatchingSvc\fma.log"
        };

        private const string EmuFolderPath = @"D:\MediaDNA_V2\Data\emu";

        public static FmaLiveSnapshot Collect(int maxTailBytes = 131072, int maxPayloadChars = 24000)
        {
            var snap = new FmaLiveSnapshot();
            var sb = new StringBuilder();

            // 1. Pasta .emu (somente leitura)
            try
            {
                if (Directory.Exists(EmuFolderPath))
                {
                    var emuFiles = new DirectoryInfo(EmuFolderPath)
                        .EnumerateFiles("*.emu", SearchOption.TopDirectoryOnly)
                        .OrderByDescending(f => f.LastWriteTime)
                        .ToList();
                    snap.EmuCount = emuFiles.Count;
                    if (emuFiles.Count > 0)
                    {
                        snap.EmuLastFile = emuFiles[0].Name;
                        snap.EmuLastTimestamp = emuFiles[0].LastWriteTime.ToString("yyyy-MM-dd HH:mm:ss");
                    }
                    sb.AppendLine($"E|{snap.EmuCount}|{snap.EmuLastFile}|{snap.EmuLastTimestamp}");
                }
            }
            catch { }

            // 2. Tail rápido read-only do fma.log (últimos 128 KB)
            string? logPath = CandidateLogPaths.FirstOrDefault(File.Exists);
            if (string.IsNullOrEmpty(logPath))
            {
                snap.Payload = sb.ToString().Trim();
                return snap;
            }

            snap.FoundLog = true;
            try
            {
                string rawChunk;
                using (var fs = new FileStream(logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    long len = fs.Length;
                    long start = Math.Max(0, len - maxTailBytes);
                    fs.Seek(start, SeekOrigin.Begin);
                    byte[] buf = new byte[len - start];
                    int read = fs.Read(buf, 0, buf.Length);
                    rawChunk = Encoding.UTF8.GetString(buf, 0, read);
                }

                var lines = rawChunk
                    .Split(new[] { "\r\n", "\n" }, StringSplitOptions.RemoveEmptyEntries)
                    .Select(l => l.Trim())
                    .Where(l => l.Length > 0)
                    .ToList();

                // Descarta possível 1ª linha cortada no seek de 128 KB
                if (lines.Count > 1 && !Regex.IsMatch(lines[0], @"^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}"))
                {
                    lines.RemoveAt(0);
                }

                // Último SearchStats e último XmlUpdate
                var lastSearch = lines.LastOrDefault(l => l.Contains("NumFingers=", StringComparison.OrdinalIgnoreCase));
                var lastXml = lines.LastOrDefault(l => l.Contains("XmlUpdate: Updated", StringComparison.OrdinalIgnoreCase));
                if (!string.IsNullOrEmpty(lastSearch)) sb.AppendLine("L|" + lastSearch);
                if (!string.IsNullOrEmpty(lastXml)) sb.AppendLine("L|" + lastXml);

                // Últimas 20 detecções confirmadas / delayed
                var detLines = lines
                    .Where(l => l.Contains("NEW DETECTION", StringComparison.OrdinalIgnoreCase))
                    .TakeLast(20)
                    .ToList();
                var added = new HashSet<string>(StringComparer.Ordinal);
                foreach (var dl in detLines)
                {
                    if (sb.Length + dl.Length + 4 > maxPayloadChars) break;
                    if (added.Add(dl)) sb.AppendLine("L|" + dl);
                }

                // Últimas 40 linhas reais do tail
                foreach (var tl in lines.TakeLast(40))
                {
                    if (sb.Length + tl.Length + 4 > maxPayloadChars) break;
                    if (added.Add(tl)) sb.AppendLine("L|" + tl);
                }
            }
            catch (Exception ex)
            {
                FileLogger.Log($"[FmaLogCollector] Aviso ao ler {logPath}: {ex.Message}");
            }

            snap.Payload = sb.ToString().Trim();
            return snap;
        }
    }
}
