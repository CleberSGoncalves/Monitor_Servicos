using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using WinServiceFleetAgent.Core;

namespace WinServiceFleetAgent
{
    public class Worker : BackgroundService
    {
        private readonly ILogger<Worker> _logger;
        private readonly IConfiguration _configuration;
        private readonly FleetOrchestrator _orchestrator;
        private readonly int _pollingIntervalSeconds;

        public Worker(ILogger<Worker> logger, IConfiguration configuration)
        {
            _logger = logger;
            _configuration = configuration;

            string hostnameOverride = _configuration["HostnameOverride"] ?? string.Empty;
            string configXmlPath = _configuration["ConfigXmlPath"] ?? @"D:\MediaDNA_V2\data\configxml.xml";
            string configMonitorConfigPath = _configuration["ConfigMonitorConfigPath"] ?? @"C:\MediaDNA_V2\applications\ConfigMonitorSVC\DNA.ConfigMonitorSVC.exe.config";
            string backupBaseDir = _configuration["BackupBaseDir"] ?? @"C:\RollbackBackups";
            string tempStagingDir = _configuration["TempStagingDir"] ?? @"C:\TempStaging";

            string siteUrl = _configuration["SharePoint:SiteUrl"] ?? string.Empty;
            string listName = _configuration["SharePoint:ListName"] ?? "Controle_Servicos";
            string clientId = _configuration["SharePoint:ClientId"] ?? string.Empty;
            string clientSecret = _configuration["SharePoint:ClientSecret"] ?? string.Empty;
            string githubToken = _configuration["GitHub:Token"] ?? string.Empty;

            _pollingIntervalSeconds = int.TryParse(_configuration["PollingIntervalSeconds"], out int interval) ? interval : 180;

            var servicesList = new List<ServiceDefinition>();
            var servicesSection = _configuration.GetSection("Services").GetChildren();
            foreach (var srv in servicesSection)
            {
                servicesList.Add(new ServiceDefinition
                {
                    ServiceName = srv["ServiceName"] ?? "",
                    InstallPath = srv["InstallPath"] ?? "",
                    ExeName = srv["ExeName"] ?? "",
                    ConfigFile = srv["ConfigFile"] ?? "",
                    GithubRepo = srv["GithubRepo"] ?? ""
                });
            }

            bool channelMonitoringEnabled = bool.TryParse(_configuration["ChannelMonitoring:Enabled"], out bool chEnabled) ? chEnabled : true;
            string multiplexesXmlPath = _configuration["ChannelMonitoring:MultiplexesXmlPath"] ?? @"D:\MediaDNA_V2\Applications\DTVCapture64\Config\Multiplexes.xml";
            string tunersStatusXmlPath = _configuration["ChannelMonitoring:TunersStatusXmlPath"] ?? @"D:\MediaDNA_V2\Applications\DTVCapture64\DTVTunersStatus.xml";
            string telemetriaApiUrl = _configuration["ChannelMonitoring:TelemetriaApiUrl"] ?? "http://localhost:9000/api/v1/Muxes";

            var autoUpdateConfig = new AutoUpdateConfig
            {
                Enabled = bool.TryParse(_configuration["AutoUpdate:Enabled"], out bool auEnabled) ? auEnabled : true,
                CheckIntervalMinutes = int.TryParse(_configuration["AutoUpdate:CheckIntervalMinutes"], out int auInterval) ? auInterval : 60,
                Source = _configuration["AutoUpdate:Source"] ?? "GitHub",
                GitHubRepo = _configuration["AutoUpdate:GitHubRepo"] ?? "kimsuportecaptacao/DNA.MonitorServiceSVC",
                EndpointUrl = _configuration["AutoUpdate:EndpointUrl"] ?? string.Empty,
                FileSharePath = _configuration["AutoUpdate:FileSharePath"] ?? string.Empty,
                CompareMethod = _configuration["AutoUpdate:CompareMethod"] ?? "Version",
                RequireSha256Validation = bool.TryParse(_configuration["AutoUpdate:RequireSha256Validation"], out bool auSha) && auSha,
                AllowDowngrade = bool.TryParse(_configuration["AutoUpdate:AllowDowngrade"], out bool auDowngrade) && auDowngrade
            };

            _orchestrator = new FleetOrchestrator(
                hostnameOverride: hostnameOverride,
                configXmlPath: configXmlPath,
                configMonitorConfigPath: configMonitorConfigPath,
                backupBaseDir: backupBaseDir,
                tempStagingDir: tempStagingDir,
                siteUrl: siteUrl,
                listName: listName,
                clientId: clientId,
                clientSecret: clientSecret,
                githubToken: githubToken,
                services: servicesList,
                channelMonitoringEnabled: channelMonitoringEnabled,
                multiplexesXmlPath: multiplexesXmlPath,
                tunersStatusXmlPath: tunersStatusXmlPath,
                telemetriaApiUrl: telemetriaApiUrl,
                autoUpdateConfig: autoUpdateConfig
            );
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            // Garante o hand-shake imediato (< 50ms) com o Service Control Manager do Windows (evita Erro 1053)
            await Task.Yield();

            // Loop dedicado leve de alta velocidade para fleet_commands (10s) — derruba latência de ~180s para <10s
            var fastCmdLoop = Task.Run(async () =>
            {
                await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
                while (!stoppingToken.IsCancellationRequested)
                {
                    try
                    {
                        _orchestrator.PollRemoteCommandsFast();
                    }
                    catch { }
                    try
                    {
                        await Task.Delay(TimeSpan.FromSeconds(10), stoppingToken);
                    }
                    catch (OperationCanceledException) { break; }
                }
            }, stoppingToken);

            // Adiciona Jitter aleatório (1 a 120s) para desincronizar chamadas pesadas entre as máquinas
            int initialJitter = Random.Shared.Next(1, 120);
            _logger.LogInformation($"WinServiceFleetAgent - Serviço iniciado com Jitter de {initialJitter}s (comandos rápidos a cada 10s).");
            await Task.Delay(TimeSpan.FromSeconds(initialJitter), stoppingToken);

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await _orchestrator.RunCycleAsync();
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "WinServiceFleetAgent - Erro ao executar ciclo do orquestrador.");
                }

                int jitterSeconds = Random.Shared.Next(0, 30);
                await Task.Delay(TimeSpan.FromSeconds(_pollingIntervalSeconds + jitterSeconds), stoppingToken);
            }

            try { await fastCmdLoop; } catch { }
            _logger.LogInformation("WinServiceFleetAgent - Serviço finalizado.");
        }
    }
}
