# Histórico do Lume

## 2.0.0-beta.11 — pré-lançamento

- Android com resolução, FPS e limite de bitrate por espectador. Transporte local H.264 em hardware compatível, ajuste térmico e modo de compatibilidade. Áudio de mídia e jogos opcional no Android 10 ou posterior.
- Correção de escala de transmissão em retrato. A captura respeita os limites da fonte.
- Prévias opcionais de tela, visíveis ou desfocadas, renovadas a cada dois minutos. O anfitrião precisa usar a Beta 11.
- Atividade do Discord no desktop via Rust, com duração e opções separadas para contagem de pessoas, convite e imagem experimental. Tudo começa desativado. Ao transmitir ou assistir a uma tela, o título da atividade passa a ser “Assistindo”.
- [Instruções, privacidade e limites dos testes](docs/BETA11.md).

## 2.0.0-beta.10.1 — teste no Android

- Compartilhamento nativo da tela com autorização a cada sessão e parada pelo Android ou pelo Lume. Sem áudio interno dos aplicativos.
- Câmera com prévia, seleção de lente, nova tentativa com restrições menores e modo compatível via CameraX. Botões de vídeo com texto no celular.
- O APK de teste tem o nome Lume Vídeo e mantém a instalação da Beta 10 separada.

## 2.0.0-beta.10 — em revisão

- Convite com tentativa de abrir o aplicativo, acesso aos downloads do GitHub e aviso antes de continuar na web. A contagem pode ser cancelada. Reabrir o mesmo endereço em até 15 minutos evita repetir o redirecionamento quando o navegador permite armazenamento.
- Perfil salvo no aparelho, acesso preservado para contas anteriores e atalho para a pasta do Lume no desktop.
- Nova escolha de áudio com pesquisa, som ao iniciar compartilhamento e controle de zoom de 50% a 300%, arraste, centralização e ajuste à janela.
- Integração da contribuição do macOS na base Tauri da Beta 9, ícone compartilhado entre plataformas, prioridade de captura no Mac e sincronização da restauração de prioridade no Windows.
- A janela de atualizações mostra a versão instalada e procura a publicação mais recente, incluindo betas. A instalação continua exigindo confirmação fora de chamadas. A limpeza de temporários do atualizador preserva arquivos desconhecidos.
- Instaladores identificados pelo aparelho, manifesto de atualização, conferência de assinaturas e SHA-256 antes de criar o rascunho.
- Revisão da chamada com correções para quedas seguidas, perda de uma fonte na mistura de áudio, seleção de câmera, preferências incompletas, envio duplicado de pedidos e proteção de chamadas em duas janelas.

## 2.0.0-beta.9

- Transmissão priorizada no Windows: enquanto a tela é compartilhada, o Lume e os processos do WebView2 que capturam e codificam o vídeo recebem prioridade alta no processador e na placa de vídeo e saem do modo de eficiência. Tudo volta ao normal quando a transmissão termina.
- Aviso quando a captura recebe poucos quadros porque o jogo ocupa a placa de vídeo, e o painel técnico mostra os FPS da captura e o motivo de cada limite.
- O Lume apaga ao abrir os instaladores que a atualização automática deixava na pasta temporária do Windows.

## 2.0.0-beta.8

- Transmissão de tela fluida: o Lume pede ao codificador que mantenha os quadros por segundo escolhidos e reduza a resolução quando faltar internet ou processamento, em vez de cair para poucos quadros. Usa H.264 por hardware quando disponível e não é mais desacelerado pelo sistema quando a janela fica atrás do jogo (Windows e macOS).
- Som da janela escolhida (recomendado): no Windows e no macOS o núcleo Rust descobre o programa dono da janela compartilhada e envia só o som dele. O Discord e a chamada ficam de fora.
- Windows 10 (versão 2004 em diante) passa a ter som por aplicativo. As fontes aparecem com o título da janela, e o som do sistema avisa que inclui o Discord.
- macOS ganha som de aplicativos e do sistema sem o Lume, capturado em Rust com o ScreenCaptureKit.
- Convite aberto no navegador chama o aplicativo Lume; entrar pelo navegador continua possível como alternativa.
- Janela do app sem recursos de navegador do WebView2: menus, atalhos, zoom, preenchimento automático e visualizador de imagens desligados.

## 2.0.0-beta.7

- Túnel da internet mais robusto: encerra componentes de conexão que ficaram abertos por um Lume fechado à força, tenta de novo por HTTP/2 quando a primeira tentativa falha e explica o motivo (limite de tentativas da Cloudflare ou falta de acesso ao serviço).
- Primeira versão entregue pelo atualizador automático para quem já tem a beta 6.

## 2.0.0-beta.6

- Electron substituído por Tauri 2 em todo o app. O núcleo Rust roda dentro do processo do app e a página fala com ele pela ponte `/native` no loopback, sem IPC do Tauri na janela.
- Atualizador reescrito em Rust com o plugin oficial do Tauri: consulta às releases do GitHub por canal, download com assinatura minisign conferida pela chave embutida, instalação só fora da chamada.
- Convites `lume://join/` com instância única: um link aberto com o Lume em execução vai para a janela atual.
- Login lembrado no cofre do sistema (Windows, macOS e Linux), métricas de CPU e memória medidas em Rust e proxy do diretório de contas no núcleo.
- Detecção de voz e decisão de bitrate em Rust compilado para WebAssembly, servido pelo núcleo a todas as páginas.
- Captura de som de aplicativos com grupos de mixagem, para trocar a janela compartilhada sem interromper o áudio.
- A prévia Native da beta 5 foi incorporada ao app principal. No Linux a sala abre no navegador, com voz e vídeo, em vez do modo só texto do WebKitGTK.
- Mesma pasta de dados das betas em Electron: contas, políticas e preferências continuam. Instale a beta 6 manualmente uma vez.

## 2.0.0-beta.5 (prévia Native)

- Prévia experimental com Tauri 2 ao lado da beta 4 em Electron, com processamento de voz em Rust e WebAssembly.

## 2.0.0-beta.4 em revisão

- Atualizador desktop com par Ed25519 temporário por execução, prova Sigstore do workflow e conferência do tamanho e SHA-256 antes de abrir o pacote.
- Nova consulta ao trocar de canal ou ativar o download automático. Descarte de pacotes incompatíveis com o canal e nova tentativa após falha de integridade.
- Compilação assinada de teste em release/beta. Ensaio de atualização com artefatos reais e transporte simulado, sem publicação automática.
- Instale a beta 4 manualmente uma vez. A beta 3 distribuída não tem a cadeia de confiança necessária.

## 2.0.0-beta.3

- Cadastro opcional e sessões independentes da sala, com recuperação, contatos, bloqueio e cópia de segurança.
- Permissões e configuração salvas por identidade do anfitrião. Aprovação manual por padrão, com entrada automática configurável.
- Convites menores com apelido, limite, validade, rotação e protocolo de abertura do aplicativo.
- Quarta trilha WebRTC para câmera, troca de fonte, prévia espelhada, resolução nativa, QHD, UHD, limite de bitrate e 120 FPS experimental.
- Efeitos sintetizados, preferências de movimento, painel técnico e indicação de dispositivo.
- Geração dos clientes Android e iOS, testes do PR, pacotes de desenvolvimento e verificação de manifesto assinado.

A beta 3 altera a sinalização. Use clientes da mesma geração. A atualização de instalações da beta 2 requer a primeira instalação manual. Os arquivos de relatório e hashes da beta 2 documentam somente aquela versão.

## 2.0.0-beta.2

Base importada no commit 7377f11. Inclui voz, texto, tela com assinaturas seletivas, áudio por processo, TLS em rede local e túnel temporário.
