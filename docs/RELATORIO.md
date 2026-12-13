# Lume 2.0.0-beta.3 • Relatório de engenharia

12 de dezembro de 2026 · [PR 1 em revisão](https://github.com/TauXLord/Lume/pull/1) · [Branch de desenvolvimento](https://github.com/TauXLord/Lume/tree/dev/lume-2b3) · [Commits do PR](https://github.com/TauXLord/Lume/pull/1/commits)

## Decisão de entrega

A revisão tem builds de teste. Mantenha o PR em revisão até concluir os ensaios em dispositivos reais, proteger o diretório de contas e configurar assinatura de distribuição. Não houve merge, implantação de serviço público ou publicação em Releases e lojas.

A auditoria partiu da [main em 7377f11](https://github.com/TauXLord/Lume/commit/7377f11334e3859dd2b2902944aa621682db69ca), após o commit inicial 92f9358. A beta 2 mantinha um perfil no JSON do desktop ou no armazenamento do navegador por origem. As portas aleatórias e os novos túneis mudavam a origem. A estrutura Person existia somente durante a sala. Não havia cadastro persistente, lista de amigos, autenticação de conta, migração nem diretório remoto. Por isso a interface podia parecer ter apagado uma conta ao sair. O fluxo de cadastro novo aproveita dados locais ainda disponíveis. Não é possível restaurar um perfil que já não esteja acessível.

Foram preservados Axum, Tokio, a porta administrativa separada, Electron com isolamento de contexto, WebRTC P2P, o mecanismo de assinaturas seletivas, a captura WASAPI/PulseAudio, o controle de áudio e o túnel verificado por hash. A nova camada de identidade é independente dos sockets de sala. Os clientes móveis usam o mesmo JavaScript de controle de mídia e o núcleo Rust remoto. Não foi criada uma segunda pilha audiovisual nativa.

## Entregas e limites

| Área | Disponível nesta revisão | Falta validar ou implementar |
| --- | --- | --- |
| [Identidade](https://github.com/TauXLord/Lume/commit/191507ece143952a9a5e320662cc484d9e33170d) | Cadastro, login, logout, recuperação rotativa, ID Ed25519, múltiplas sessões, revogação, exclusão, migração transacional e backup verificado | Diretório hospedado, proteção de chaves em repouso no servidor, sincronização contínua com resolução de conflitos, recuperação automatizada após desastre |
| [Salas](https://github.com/TauXLord/Lume/commit/f2791cadb6bb9f2336076656ddab6fcd0c49796c) | Cinco cargos, fila, cinco modos, limites, imagem, nome, tranca, expulsão, banimento por ID, restrições de mídia, apagamento de mensagens e transferência administrativa | Hospedagem que sobreviva à saída do anfitrião, moderação de transporte contra cliente P2P adulterado, autorização de contas ausentes e auditoria das mudanças |
| [Perfis e convites](https://github.com/TauXLord/Lume/commit/bb59da4eb3ade330a0cb1b6d630fa90520a52109) | URL do túnel com código aleatório curto, apelido opcional, limite de usos e tempo, revogação, código L2 para LAN, página de confirmação e esquema lume. Avatar, bio, privacidade, presença por categoria, amigos e bloqueios no mesmo diretório | Domínio permanente, App Links e Universal Links verificados, abertura pelo sistema em dispositivos reais, convites que sobrevivam ao túnel, convite direto pela lista de amigos, amigos em comum, invisibilidade completa e distinção automática de notebook |
| [Mídia](https://github.com/TauXLord/Lume/commit/35520f8bced4d6e70dbce9e64cbd69553eb32201) | Limites de 480p a 2160p e nativa, 15/24/30/60/120 FPS, bitrate independente, recepção reduzida, troca de fonte com reversão, áudio isolado por captura e câmera simultânea com prévia | Testar hardware 4K, 120 FPS, monitores ultrawide, OBS e outros dispositivos virtuais, drivers e áudio real ao trocar jogos. Os controles são tetos |
| [Interface](https://github.com/TauXLord/Lume/commit/f5c7800f4212bdeda2052aa7c1a5dc467991fcb9) | 18 efeitos originais Web Audio, controle geral e individual, prévia, restauração e silêncio em Não Perturbe. Animações de entrada, cliques, estados de voz e painéis, três níveis e respeito ao movimento reduzido | Algumas saídas e reorganizações ainda são imediatas. Não há tema claro. Em captura de áudio do sistema o cliente suprime os efeitos locais, sem controle integral do loopback do SO |
| Diagnóstico | Taxas, volumes, RTT, jitter, perda, codecs, quadros, tempos, tipo de rota, histórico e relatório por lista permitida. CPU e memória Electron no desktop | CPU do núcleo, GPU, latência total da transmissão, comprovação de aceleração e gráficos históricos por métrica |
| [Mobile](https://github.com/TauXLord/Lume/commit/f37bcbe138fe752f9de15b18725493013426af9e) | Projetos gerados com permissões, notificações locais, câmera, voz, chat, recepção de tela, controles, esquema de convite e contas quando configuradas | MediaProjection e ReplayKit nativos, áudio de outros apps, hospedagem, LAN com pin, push, login seguro persistente, background, Bluetooth e testes físicos Android × iPhone × desktop |
| [Distribuição](https://github.com/TauXLord/Lume/commit/2cfa4f747022b57326072df1aafb8214b03bf2d2) | GitHub Releases, SemVer, Stable/Beta, verificação inicial, manual e periódica, notas, download opcional automático com progresso, Ed25519 e SHA-256 por alvo, bloqueio de instalação em chamada, CI e rascunho beta manual | Chave de distribuição real, atualização entre dois releases, progresso nativo e rollback de instalação, assinatura de editor, notarização, TestFlight e Play Store |

## Validação reproduzível

A [integração contínua](https://github.com/TauXLord/Lume/actions/runs/49040032509) executa os testes e gera o APK. Os [pacotes desktop e a compilação Apple](https://github.com/TauXLord/Lume/actions/runs/49040032508) usam a revisão [35f7712](https://github.com/TauXLord/Lume/commit/35f771299d2bd2919d0b60fc07a2c5413d0ea60a). Os commits seguintes de teste e documentação não alteram os clientes. As saídas do Actions ficam sujeitas à retenção do GitHub.

| Ensaio | Evidência obtida |
| --- | --- |
| Rust | 6 testes originais passaram na beta 2. Os 8 testes atuais passaram. Cargo fmt passou. Clippy avisou sobre o provedor ring do rustls já presente em LAN, sem suporte pós-quântico |
| Node | 10 testes de interface e mídia e 2 testes de atualização passaram. Assinatura inválida, hash incorreto, truncamento, alvo e versão errados foram rejeitados |
| Diretório | Criou conta, encerrou a sala e o processo, reabriu com o mesmo ID, preferências e restrição, negou visitante, revogou sessão, autenticou novamente e conferiu o backup |
| Sinalização | TLS 1.3, pin incorreto recusado, pin correto aceito, fila, excesso de capacidade recusado, troca de convite, 6 reconexões e 6 replays negados |
| Electron Linux | Janela de desenvolvimento sem monitor físico, cadastro, áudio salvo, métricas de processo, admissão, inscrição e cancelamento de vídeo, chat, reconexão e encerramento |
| WebRTC | Quatro trilhas negociadas. A oferta foi mantida ao substituir o vídeo. A tentativa com trilha encerrada retornou à anterior. O backend de teste informou que controlou a qualidade em uma negociação |
| Duas janelas | Câmera sintética 320 × 240 e tela reproduzidas juntas. O receptor de 390 px manteve a trilha de vídeo após troca de 1280 × 720 para 960 × 540 e cancelamento posterior. A restrição de microfone também chegou ao visitante |
| Alta resolução | Em loopback com aiortc, 76 quadros decodificados em cada janela de cerca de 5 s para 2560 × 1440 e 3840 × 2160 a 15 FPS solicitados. Vídeo gerado com padrão simples. Não representa um jogo real |
| Mobile | A geração e sincronização Capacitor passaram. A máquina Linux local não tinha SDK Android nem Xcode. O GitHub Actions compilou APK de depuração e projeto Apple para simulador sem assinatura. A segunda tentativa Android superou uma limitação HTTP 429 do Maven. O conteúdo web do APK foi comparado com o bundle local |

Para reproduzir os testes gerais use o [README](../README.md). Para o teste adicional de interface em Linux, execute em ambiente descartável, com Electron instalado e sem dados pessoais.

```sh
desktop/node_modules/electron/dist/electron tests/video-ui.cjs "$PWD/target/release/lume" --ozone-platform=headless --allow-loopback-in-peer-connection
python3 tests/loopback.py target/release/lume --uhd
LUME_TEST_SECONDS=60 python3 tests/loopback.py target/release/lume --stress
```

### Desempenho local

A e B usaram o mesmo ambiente Linux x64, perfil Cargo release, 24 participantes simulados no mesmo computador, 96 mensagens para todos e aproximadamente 45 s. O ensaio de carga usou 64 participantes e 256 mensagens por 65,56 s. Os indicadores p50 e p95 medem o envio de uma mensagem até a chegada a todos os clientes. A medição de CPU e RSS inclui só o processo Rust. Os codecs de teste rodam nos pares Python.

| Revisão | p50 em ms | p95 em ms | Pico RSS em MiB | CPU média de um núcleo |
| --- | ---: | ---: | ---: | ---: |
| A · beta 2 | 0,600 | 3,925 | 6,934 | 0,267% |
| B · beta 3 | 0,576 | 1,311 | 7,422 | 0,378% |
| Beta 3 · carga com 64 | 1,344 | 5,624 | 14,188 | 0,534% |

O pico de memória aumentou 0,488 MiB e a CPU média subiu 0,111 ponto percentual em B. Uma rodada intermediária com 24 participantes registrou p95 de 5,730 ms. A dispersão impede concluir que houve ganho de latência. O teste não mede internet, consumo de bateria, CPU ou GPU do jogo. Na janela Electron de desenvolvimento a soma PSS de seis processos ficou perto de 273 MiB em uma amostra, com o núcleo medido separadamente.

## Dependências e operação

O Rust recebeu argon2 0.5.3, rusqlite 0.37.0 com SQLite embutido e backup, e ring 0.17 como dependência direta. O desktop passou a usar semver 7.8.6. O projeto móvel inclui Capacitor 8, App, Local Notifications, Android, iOS e esbuild. Nenhum motor de captura existente foi removido.

Consulte [operação, recuperação e controles](OPERACAO.md) e [ferramentas, permissões, build, instalação, CI e custos](PLATAFORMAS.md). A topologia atual permite teste local sem domínio nem serviço pago. Hospedagem pública de identidades, domínio estável, tráfego TURN, backups externos, assinaturas e contas de lojas exigem orçamento e configuração separados.

## Pacotes de teste

Os hashes em [SHA256-beta3.txt](SHA256-beta3.txt) identificam somente os arquivos conferidos desta entrega. O ZIP do Windows corresponde ao arquivo de transporte original do Actions, que contém o EXE. Android e macOS são respectivamente o APK e os ZIPs internos extraídos do arquivo de transporte. Uma recompilação pode mudar os hashes e a assinatura de debug. Compare o arquivo baixado com a linha correspondente. Em PowerShell use `Get-FileHash -Algorithm SHA256`, no macOS use `shasum -a 256` e no Linux use `sha256sum`, seguidos do caminho do arquivo.

| Plataforma | Verificação específica |
| --- | --- |
| Windows x64 | Corrigido o caminho da árvore de arquivos para o NSIS nativo. O instalador passou nas verificações de formato PE, tamanho e CRC do NSIS. Sem Authenticode. A instalação em máquina real continua pendente |
| Linux x64 | O pacote Debian foi extraído. O núcleo distribuído passou nos ensaios de conta e quatro trilhas. O SHA-256 do cloudflared confere com a lista do servidor. O teste de interface usou Electron de desenvolvimento, sem instalar no sistema |
| macOS Apple Silicon e Intel | Build e verificação codesign ad hoc em cada arquitetura. A correção no Intel assina primeiro os componentes internos sem assinatura. Conferidos os hashes de páginas de sete binários Mach-O por arquitetura e os metadados. O ASAR coincide com o Linux. Sem notarização |
| Android | APK de depuração para teste interno. Não inclui servidor de contas público configurado. Use o convite de internet para entrar como visitante |
| iPhone e iPad | Compilação do mesmo projeto Xcode para o SDK do simulador. Não foi gerado IPA instalável |

## Próximos critérios de aprovação

1. Verificar identidade e recuperação em diretório HTTPS de ensaio, restringir cadastro, proteger chaves em repouso, testar restauração e isolar perfis no mesmo sistema operacional.
2. Ensaiar instalação sobre a beta 2 e atualização assinada entre duas versões de teste em máquinas descartáveis. Verificar cópia anterior, bloqueio durante chamada e recuperação após queda.
3. Validar o esquema de convite, áudio de aplicativos, câmera virtual, proporções ultrawide e troca de captura em cada desktop com hardware real.
4. Integrar captura e continuidade nativas e medir falhas, consumo de dados e energia em chamadas cruzadas com Android, iPhone e iPad. Somente depois avaliar distribuição em lojas.
