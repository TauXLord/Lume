# Lume 2.0.0-beta.4

**Versão de desenvolvimento em revisão.** Não há release estável desta revisão. O cadastro agora é opcional. Abra **Conta** para criar uma identidade e guarde a chave de recuperação. Sair da sala preserva a conta. Por padrão ela fica neste computador. Para entrar em mais de um dispositivo e usar a lista de amigos compartilhada, configure um diretório comum antes do cadastro.

**Atualização da beta 3 para a beta 4** — Feche o Lume e instale a beta 4 manualmente. Em **Configurações → Atualizações**, escolha **Beta** e ative o download automático para receber betas futuras publicadas. O Lume verifica a origem e pede confirmação antes de abrir o instalador fora de chamadas. [Como funciona a assinatura](docs/PLATAFORMAS.md#atualizações-e-ci).

- [Relatório de implementação e validação da beta 3](docs/RELATORIO.md)
- [Contas, backup, privacidade, permissões e rede](docs/OPERACAO.md)
- [Desktop, Android, iPhone, iPad e distribuição](docs/PLATAFORMAS.md)
- [Histórico](CHANGELOG.md)

A sala usa quatro trilhas independentes para tela, voz, som compartilhado e câmera. Abra o perfil de um participante para ver seu ID ou alterar permissões. Use **Gerenciar sala** para definir limite e modo de entrada. O botão de câmera permite conferir a prévia antes do envio. Durante a transmissão, o botão de setas circulares troca a fonte. As opções de qualidade vão até 2160p ou nativa, sempre limitadas pela captura real. No diagnóstico, confira o que chegou ao par.

## Modelo de conexão

Salas privadas temporárias com voz, compartilhamento de tela e chat. O núcleo hospeda uma sala por processo. A janela de desktop incorpora o cliente e o motor WebRTC. O convidado também pode usar o link de internet no navegador. Os participantes devem usar a mesma geração do protocolo. O cliente 1.0 não negocia as novas assinaturas de vídeo.

## Instalação dos pacotes prontos

Consulte LEIA-ME.txt. Os hashes e o relatório HTML da beta 2 são históricos. Não é necessário instalar Rust ou Node para usar os pacotes prontos. Os pacotes são experimentais e não há certificado de editor confiável. Confira o SHA-256 do artefato específico. Não ignore alertas do sistema. A alternativa é compilar localmente a partir do código revisado.

- **Windows 10/11 x64**. Se o download estiver em ZIP, extraia primeiro e execute Lume-win32-x64.exe. A instalação NSIS por usuário usa a pasta Programs em LocalAppData e cria atalhos. Desinstale por Aplicativos instalados. Para capturar o áudio de processos prefira Windows 11. O loopback por processo exige suporte do sistema, a partir da build 20348. No Windows 10 22H2 comum use o áudio do sistema com cuidado, uma entrada dedicada ou uma aba no navegador.
- **macOS 15 ou superior**. Escolha Apple Silicon ou Intel conforme o processador. Extraia o ZIP pelo Finder, mova Lume.app para Aplicativos e abra. Conceda somente os acessos que você escolheu usar em Privacidade e Segurança, incluindo rede local, microfone e gravação de tela e áudio do sistema. Se precisar, reinicie o aplicativo. A assinatura ad hoc não tem notarização e o Gatekeeper pode impedir a abertura. Para remover, apague o app de Aplicativos.
- **Debian 13, Ubuntu 24.04 ou compatível, x86-64**. Requer glibc 2.39 ou superior e sessão gráfica. Na pasta do instalador, use o comando abaixo. Para remover use `sudo apt remove lume-desktop`. O Electron precisa de um sandbox disponível. Em distribuições com restrições de namespaces de usuário, solicite uma política apropriada ao administrador. Mantenha as proteções ativadas.

```sh
sudo apt install ./Lume-linux-x64.deb
```

## Primeiro uso

1. Defina o nome. Para um ensaio sem internet, crie uma sala com **Teste neste computador**, clique em Convidar e abra o link em outra aba local. Cada membro precisa de um nome diferente.
2. Para dois aparelhos na mesma rede, escolha o IPv4 privado do anfitrião e envie o código L2- por um canal confiável. O amigo cola em **Entrar** no app. O certificado temporário é conferido pelo app. Não aceite certificados desconhecidos no navegador. Se não houver IPv4 privado disponível, a opção não aparece. O firewall deve permitir a sessão de entrada nessa rede.
3. Para amigos em outras redes, use **Internet**. O anfitrião mantém o Lume aberto, apresenta um link ou código, confere os seis dígitos por outro canal e aprova cada entrada no modo padrão. Os dígitos ajudam a conferir o pedido e não substituem o convite. O código L2- contém o mesmo segredo do link.
4. Ligue o microfone ou compartilhe uma tela somente quando desejar. Confira o conteúdo antes de iniciar. Para impedir eco, escolha apenas as fontes de áudio desejadas e use fones. Ajustes de entrada e processamento do microfone passam a valer ao desligá-lo e ligá-lo novamente. Ganho e limiar mudam a voz enviada. Os volumes de reprodução e silenciamentos são locais.
5. Abra **Assistir** nas pessoas de interesse. O destaque recebe prioridade. Você pode ocultar telas, usar tela cheia ou abrir Picture-in-Picture se o dispositivo permitir. No navegador, a opção de som de aba depende do seletor de captura. No desktop, compartilhe o jogo em janela se ele não aparecer em tela cheia exclusiva.

## Arquitetura

- `src/main.rs` contém o servidor Axum/Tokio, os recursos da interface embutidos e as portas distintas para anfitrião e visitantes. A porta administrativa só escuta no loopback. `src/room.rs` mantém fila, presenças e assinaturas na memória. O módulo de políticas salva cargos, restrições e configuração em SQLite. O diretório de contas é separado da sinalização. `src/lan.rs` usa TLS 1.3 e certificado efêmero. `src/tunnel.rs` confere o hash do helper e acompanha o processo de internet.
- `desktop/main.cjs` controla a janela, privilégios, consentimento e persistência. `preload.cjs` define o conjunto de chamadas permitidas. `streams.cjs` trata a seleção de áudio e o transporte PCM. `src/system_audio.rs` usa WASAPI no Windows. No Linux, pactl e parec precisam estar disponíveis em /usr/bin.
- `web/rtc.js` conecta os pares necessários. O menor identificador inicia a oferta com tela, voz, som compartilhado e câmera em trilhas independentes. `web/adaptive.js` trata estatísticas, perda, tempo de ida e volta, limitações de CPU e orçamento por destinatário. `web/view.js` acompanha visibilidade e destaque. Os demais módulos cuidam de captura, áudio, preferências e fluxo da sala.
- A pasta `tests` contém apenas verificações. Nenhum gerador de áudio, vídeo ou comando de teste é incluído no aplicativo instalado.

## Configuração e dados

O host lê as variáveis de ambiente ao abrir o aplicativo. Use `LUME_CAPACITY` para alterar a capacidade padrão de 24, entre 2 e 128. Acima de 24, dimensione upload e CPU antes de convidar grupos. A configuração é um limite defensivo de sinalização e não garante que todos possam falar e transmitir ao mesmo tempo. Cada fluxo P2P acrescenta custo por espectador. Não há SFU.

A sala de internet usa o STUN da Cloudflare. Se a conexão direta falhar, configure em conjunto `LUME_TURN_URL`, `LUME_TURN_USER` e `LUME_TURN_PASS` no processo anfitrião. Use um servidor de confiança com URL turns e credenciais temporárias e restritas. As credenciais chegam aos clientes aceitos. Não coloque senhas permanentes no código nem no instalador. O túnel temporário pode expirar e não garante disponibilidade. Trocar o convite revoga pedidos pendentes, sem expulsar membros aceitos. Para retirar uma pessoa, remova-a e tranque a sala.

As preferências locais ficam no arquivo ajustes-v2.json no diretório de dados do app. Feche-o antes de apagar esse arquivo para redefinir as opções. Procure Lume dentro de AppData/Roaming no Windows, Library/Application Support no Mac ou ~/.config no Linux. A foto é uma miniatura JPEG. O app mantém dados de até 150 ajustes individuais por ID de conta ou, para visitantes, por nome ou ID temporário. Visitantes com o mesmo nome podem herdar o volume local. IDs de dispositivos podem mudar entre sessões. No navegador, o armazenamento é por origem e um novo túnel muda de origem. A sala não grava áudio ou vídeo e o chat fica em memória. O provedor do túnel participa do transporte de chat e sinalização. WebRTC pode revelar IPs. Não exponha convites, tokens ou saídas de inicialização.

## Compilação nativa

Use Rust estável 1.92 ou compatível, Cargo e Node.js 24 com npm. Python 3.12 é usado em testes e empacotamento. Os componentes da interface já estão no repositório. Execute na raiz descompactada.

- **Windows x64**. Instale Visual Studio Build Tools com C++ e Windows SDK, Rust MSVC x64 e Node x64. Para instalar o pacote final, o compilador do instalador é NSIS 3 com makensis no PATH. O Rust compilado por MSVC funciona com o mesmo processo principal.
- **macOS**. Instale as ferramentas de linha de comando do Xcode, Rust e Node da arquitetura de destino. Para compilar separadamente use `rustup target add aarch64-apple-darwin x86_64-apple-darwin` e `cargo build --locked --release --target aarch64-apple-darwin` ou substitua o destino por `x86_64-apple-darwin`. Nesse caso o executável fica em target/DESTINO/release. Use o Electron da mesma arquitetura.
- **Linux x64**. Instale build-essential, pkg-config, as bibliotecas de execução do Electron indicadas em scripts/linux.py e dpkg-dev. Para o áudio por aplicativo, instale pulseaudio-utils com servidor PulseAudio ou pipewire-pulse compatível. No Wayland, use PipeWire e o portal da sua sessão gráfica.

```sh
cargo test --locked
cargo build --release --locked
npm ci --prefix desktop --ignore-scripts
node desktop/node_modules/electron/install.js
```

Em Windows PowerShell, prepare a execução local assim.

```powershell
New-Item -ItemType Directory -Force -Path desktop/runtime/bin
Copy-Item target/release/lume.exe desktop/runtime/bin/
npm --prefix desktop start
```

Em macOS e Linux, use estes comandos.

```sh
mkdir -p desktop/runtime/bin
cp target/release/lume desktop/runtime/bin/
npm --prefix desktop start
```

Para executar o núcleo com o navegador padrão, abra o binário Rust diretamente. A opção `--no-open` imprime um endereço privado. Não o compartilhe. O aplicativo desktop administra o núcleo por um processo filho. Para usar **Internet** durante o desenvolvimento, adicione ao diretório do binário Rust o executável oficial do [cloudflared 2026.12.0](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.0) da tabela. Extraia o arquivo interno nos Macs e dê permissão de execução em sistemas Unix. O hash conferido está em src/tunnel.rs. Não é necessário baixar o helper para os testes locais.

| Destino | Download oficial | Nome final |
| --- | --- | --- |
| Windows | cloudflared-windows-amd64.exe | cloudflared.exe |
| Linux | cloudflared-linux-amd64 | cloudflared |
| Apple Silicon | cloudflared-darwin-arm64.tgz | cloudflared |
| Mac Intel | cloudflared-darwin-amd64.tgz | cloudflared |

## Empacotar

Baixe a distribuição ZIP apropriada do [Electron 45.7.0](https://github.com/electron/electron/releases/tag/v45.7.0), confira o SHA-256 e extraia em uma pasta chamada electron-dist. No Mac preserve os links simbólicos. O arquivo version precisa estar na raiz dessa pasta. Coloque o helper da tabela em desktop/runtime/bin. Use um diretório de saída novo. O comando de preparação confere o helper, empacota somente os arquivos de execução em ASAR, configura as permissões do Mac e confirma os fuses. Os scripts de build não são carregados em produção.

```sh
npm ci --prefix scripts --ignore-scripts
```

No **Windows**, use PowerShell na raiz do projeto e garanta que o NSIS está no PATH.

```powershell
python scripts/stage.py win32-x64 electron-dist target/release/lume.exe desktop/runtime/bin/cloudflared.exe pacote-win
python scripts/windows.py pacote-win Lume-win32-x64.exe
```

No **Linux**, para produzir o pacote Debian use a raiz do projeto.

```sh
python3 scripts/stage.py linux electron-dist target/release/lume desktop/runtime/bin/cloudflared pacote-linux
python3 scripts/linux.py pacote-linux Lume-linux-x64.deb
```

No **Mac**, substitua darwin-arm64 por darwin-x64 para Intel. O script de assinatura local requer o codesign da Apple. Para distribuição pública, use certificado Developer ID, direitos adequados, assinatura dos componentes na ordem correta e notarização. O helper original deve conservar seu hash. Se distribuí-lo com outra assinatura, revise a procedência e atualize o hash em src/tunnel.rs antes de recompilar.

```sh
python3 scripts/stage.py darwin-arm64 electron-dist target/release/lume desktop/runtime/bin/cloudflared pacote-mac
sh scripts/macos.sh pacote-mac/Lume.app
ditto -c -k --keepParent pacote-mac/Lume.app Lume-darwin-arm64.zip
```

## Validação reproduzível

Os testes de mídia usam padrões sintéticos e comunicação local. Não acessam a tela ou o microfone do usuário. Os comandos abaixo usam caminhos Unix. Em Windows acrescente a extensão .exe ao binário e use o interpretador da venv em Scripts.

```sh
cargo test --locked
cargo build --locked
cargo build --release --locked
cargo clippy --locked --all-targets
node --test tests/interface.mjs tests/updater.cjs
npm ci --prefix tests
node tests/media.mjs target/release/lume
python3 -m venv .venv
.venv/bin/python -m pip install -r tests/requirements.txt
.venv/bin/python tests/directory.py target/release/lume
.venv/bin/python tests/loopback.py target/debug/lume --lan
.venv/bin/python tests/loopback.py target/release/lume
.venv/bin/python tests/loopback.py target/release/lume --stress
```

O ensaio --lan usa loopback exclusivamente na compilação de depuração. Em release só são aceitos IPv4 privados para esse modo. O teste normal abre 24 clientes, o prolongado abre 64. tests/media.mjs usa libwebrtc para negociar as quatro trilhas com o módulo JavaScript da aplicação, sem depender do transporte de mídia na máquina de teste. O ensaio Python realiza o transporte e a decodificação com aiortc.

No Linux, com pulseaudio e pulseaudio-utils instalados, rode `bash tests/null-audio.sh` para testar somente o monitor virtual isolado. Para verificar o fluxo desktop em uma cópia temporária use `bash tests/desktop-linux.sh electron-dist/electron target/release/lume`. A instrumentação não faz parte do pacote. Em ambientes sem tela podem ocorrer avisos de EGL e mDNS. A verificação adicional `python3 tests/macho.py pacote-mac/Lume.app` verifica hashes de páginas de binários finos assinados ad hoc e o cabeçalho ASAR. A validação oficial do app no macOS exige codesign, Gatekeeper e teste de execução.

## Mudanças e validação da beta 2

A identificação de cada fonte agora usa uma chave temporária, descartada após a seleção. O pedido de áudio nativo deve corresponder à lista autorizada. Um cancelamento aborta operações assíncronas e interrompe trilhas que cheguem após uma queda. O indicador de captura diferencia tela com e sem áudio. No Linux X11 a consulta de monitores é separada da consulta de janelas. No Wayland há uma única consulta ao portal.

O modo **Aplicativos ativos com exclusões** permite marcar vários fluxos que devem ficar de fora. Só entram os fluxos ativos desmarcados no momento da seleção, até 16. O Lume é filtrado por nome. Rótulos que contêm Discord começam marcados. Isso é uma conveniência, não uma identificação confiável de processos. Revise a lista, especialmente se houver processos filhos. Para conteúdo sensível, prefira transmitir apenas um aplicativo selecionado. O modo não adiciona novas fontes por conta própria. Se o nome não corresponder ao aplicativo esperado, compartilhe sem som. No Windows, opções de loopback por processo só aparecem em builds a partir de 20348.

### Teste gráfico isolado em Linux

Requer um ambiente de testes descartável, sem conteúdo pessoal, com Xvfb, xauth, xdpyinfo, openssl, PulseAudio, pulseaudio-utils e Electron 45.7.0 original. O teste inicia um display virtual próprio com autenticação e uma saída de áudio virtual vazia. O servidor X usa a porta do display 133. Execute o teste apenas em ambiente isolado sem acesso externo a essa porta. A flag de loopback existe apenas no processo de teste. Não use uma sessão gráfica pessoal. O teste transmite o conteúdo do display descartável entre duas janelas e gera três tons, sem câmera ou microfone físico.

```sh
bash tests/isolated-x11.sh /caminho/para/electron target/release/lume
```

Para validar o transporte por relay no mesmo computador, o teste aceita três variáveis opcionais em conjunto. LUME_LOCAL_TURN_PORT, LUME_LOCAL_TURN_USER e LUME_LOCAL_TURN_PASS devem apontar a um servidor de laboratório autenticado no loopback, com credenciais efêmeras e porta entre 1024 e 65535. A presença da porta força a política relay apenas no cliente de teste. O núcleo ignora essas variáveis nos modos LAN e Internet. Não permita encaminhamento para endereços locais em um TURN público. O servidor de laboratório não integra o pacote.

O ensaio de sinalização com 64 participantes usa 180 s de intervalo alvo em modo --stress. Para um ensaio curto, defina LUME_TEST_SECONDS=60 somente no processo de teste. As medições das betas anteriores constam de tests/medicoes.txt. Os resultados desta revisão estão em docs/RELATORIO.md. O relatório separa os testes de protocolo com aiortc dos testes gráficos com duas janelas reais no display virtual.
