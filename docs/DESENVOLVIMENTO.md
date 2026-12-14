# Desenvolvimento do Lume

## Primeiro uso

1. Abra o Lume. No Windows e no Mac a sala aparece na janela do app. No Linux abre uma janela pequena de controle e a sala abre no seu navegador padrão. Use Chrome, Edge, Brave ou Firefox atualizados. Defina o nome. Para um ensaio sem internet, crie uma sala com **Teste neste computador**, clique em Convidar e abra o link em outra aba local. Cada membro precisa de um nome diferente.
2. Para dois aparelhos na mesma rede, escolha o IPv4 privado do anfitrião e envie o código L2- por um canal confiável. O amigo cola em **Entrar** no app. O núcleo Rust do convidado confere o certificado temporário pelo código e só então conecta. Não aceite certificados desconhecidos no navegador. Se não houver IPv4 privado disponível, a opção não aparece. O firewall deve permitir a sessão de entrada nessa rede.
3. Para amigos em outras redes, use **Internet**. O anfitrião mantém o Lume aberto, apresenta um link ou código, confere os seis dígitos por outro canal e aprova cada entrada. Os dígitos ajudam a conferir o pedido e não substituem o convite. O código L2- contém o mesmo segredo do link.
4. Ligue o microfone ou compartilhe uma tela somente quando desejar. Confira o conteúdo antes de iniciar. Para impedir eco, escolha apenas as fontes de áudio desejadas e use fones. Ajustes de entrada e processamento do microfone passam a valer ao desligá-lo e ligá-lo novamente. Ganho e limiar mudam a voz enviada. Os volumes de reprodução e silenciamentos são locais.
5. Abra **Assistir** nas pessoas de interesse. O destaque recebe prioridade. Você pode ocultar telas, usar tela cheia ou abrir Picture-in-Picture se o dispositivo permitir. No navegador, a opção de som de aba depende do seletor de captura. A tela ou a janela é escolhida no seletor do sistema ou do navegador. Compartilhe o jogo em janela se ele não aparecer em tela cheia exclusiva.

## Arquitetura

- `src/lib.rs` expõe o núcleo como biblioteca. `src/server.rs` contém o servidor Axum/Tokio, os recursos da interface embutidos e as portas distintas para anfitrião e visitantes. A porta administrativa só escuta no loopback. `src/room.rs` mantém a fila, permissões, assinaturas e sessões na memória. Uma mensagem para todos é serializada uma única vez e compartilhada por contagem de referências. `src/lan.rs` usa TLS 1.3 e certificado efêmero. `src/tunnel.rs` confere o hash do helper e o encerra junto com o núcleo.
- `src/native.rs` substitui o preload do Electron. Só a página que tem a chave privada do anfitrião abre `/native`, na mesma origem do loopback. Por ali passam preferências, endereços de rede local, a lista de fontes de áudio, o indicador de captura e o pedido de nova sala. Cada operação é conferida no Rust. `src/relay.rs` conecta o convidado de rede local ao anfitrião com TLS 1.3, aceita apenas o certificado cujo SHA-256 veio no convite e repassa as mensagens. `src/capture.rs` entrega o som de aplicativos em quadros binários. No Linux usa pactl e parec de /usr/bin. No Windows, `src/system_audio.rs` usa o loopback por processo do WASAPI numa thread do próprio app.
- `src/accounts.rs` guarda contas, sessões e amigos em SQLite e assina o desafio de entrada com a chave da conta. `src/policy.rs` guarda a política de cada sala por dono. `dsp/lib.rs` é compilado para WebAssembly por `build.rs` e servido como `/media.wasm`.
- `src/main.rs` é a versão de linha de comando, que abre a sala no navegador padrão. `desktop/` é o app Tauri 2. O núcleo roda dentro do processo do app. Nenhuma janela recebe a IPC do Tauri, e a janela só navega para o endereço privado do núcleo atual. Downloads e janelas novas são recusados.
- `web/rtc.js` conecta os pares necessários. O menor identificador inicia a oferta com vídeo, voz e som compartilhado em trilhas independentes. `web/adaptive.js` trata estatísticas, perda, tempo de ida e volta, limitações de CPU e orçamento por destinatário. `web/view.js` acompanha visibilidade e destaque. `web/native.js` fala com o núcleo. Os demais módulos cuidam de captura, áudio, preferências e fluxo da sala.
- A pasta `tests` contém apenas verificações. Nenhum gerador de áudio, vídeo ou comando de teste é incluído no aplicativo instalado.

## Configuração e dados

O núcleo lê as variáveis de ambiente ao abrir o aplicativo. Use `LUME_CAPACITY` para alterar a capacidade padrão de 24, entre 2 e 128. Acima de 24, dimensione upload e CPU antes de convidar grupos. A configuração é um limite defensivo de sinalização e não garante que todos possam falar e transmitir ao mesmo tempo. Cada fluxo P2P acrescenta custo por espectador. Não há SFU.

A sala de internet usa o STUN da Cloudflare. Se a conexão direta falhar, configure em conjunto `LUME_TURN_URL`, `LUME_TURN_USER` e `LUME_TURN_PASS` no processo anfitrião. Use um servidor de confiança com URL turns e credenciais temporárias e restritas. As credenciais chegam aos clientes aceitos. Não coloque senhas permanentes no código nem no instalador. O túnel temporário pode expirar e não garante disponibilidade. Trocar o convite revoga pedidos pendentes, sem expulsar membros aceitos. Para retirar uma pessoa, remova-a e tranque a sala.

O perfil e os controles locais ficam no arquivo ajustes-v2.json, gravado pelo núcleo Rust com permissão só do usuário. É a mesma pasta das versões anteriores, então as preferências continuam. Feche o app antes de apagar esse arquivo para redefinir as opções. Procure Lume dentro de AppData/Roaming no Windows, Library/Application Support no Mac ou ~/.config no Linux. A foto é uma miniatura JPEG. O app mantém dados de até 150 ajustes individuais por nome de usuário. Nomes não são identidades permanentes. Outro usuário com o mesmo nome pode herdar o volume local. IDs de dispositivos podem mudar entre sessões. Um convidado que entra pelo navegador guarda as preferências no próprio navegador, por origem, e um novo túnel muda de origem. A sala não grava áudio ou vídeo e o chat fica em memória. O provedor do túnel participa do transporte de chat e sinalização. WebRTC pode revelar IPs. Não exponha convites, tokens ou saídas de inicialização.

## Compilação nativa

Use Rust estável 1.88 ou superior, Cargo e Node.js 24 com npm. Python 3.12 é usado em testes e no download conferido do helper. Os componentes da interface já estão no repositório. A detecção de voz é compilada para WebAssembly durante o build, então instale também esse alvo com `rustup target add wasm32-unknown-unknown`. Execute os comandos na raiz.

- **Windows x64**. Instale Visual Studio Build Tools com C++ e Windows SDK e Rust MSVC x64. O WebView2 já vem no Windows 10 e 11 atuais.
- **macOS**. Instale as ferramentas de linha de comando do Xcode e Rust. Para Intel em um Mac Apple Silicon use `rustup target add x86_64-apple-darwin`.
- **Linux x64**. Instale build-essential, pkg-config, libwebkit2gtk-4.1-dev, libayatana-appindicator3-dev, librsvg2-dev, libxdo-dev e libdbus-1-dev (cofre do login). Para o som de aplicativos, instale pulseaudio-utils com PulseAudio ou pipewire-pulse.

```sh
cargo test --locked --workspace
npm ci --prefix desktop
npm --prefix desktop run dev
```

Para executar só o núcleo com o navegador padrão, use `cargo run --release -p lume`. A opção `--no-open` imprime um endereço privado. Não o compartilhe. Para usar **Internet** durante o desenvolvimento, rode `python3 scripts/helper.py` com o destino do seu sistema, por exemplo x86_64-unknown-linux-gnu. O script baixa o [cloudflared 2026.12.0](https://github.com/cloudflare/cloudflared/releases/tag/2026.12.0) oficial, confere o SHA-256 gravado em src/tunnel.rs e o grava em desktop/binaries. Para o núcleo de linha de comando, copie esse arquivo com o nome cloudflared para a pasta do binário. Não é necessário baixar o helper para os testes locais.

## Empacotar

O caminho recomendado é o GitHub Actions em `.github/workflows/build.yml`. Ele roda os testes no Linux e gera os instaladores de Windows, macOS Apple Silicon, macOS Intel e Linux. Para empacotar no próprio computador, use o destino do sistema:

```sh
python3 scripts/helper.py x86_64-unknown-linux-gnu
cd desktop
npm ci
npx tauri build --bundles deb --config tauri.helper.json
```

No Windows use x86_64-pc-windows-msvc e `--bundles nsis`. No Mac use aarch64-apple-darwin ou x86_64-apple-darwin, `--target` com o mesmo valor e `--bundles app,dmg`. O instalador fica em target/release/bundle ou em target/DESTINO/release/bundle. Para gerar também os pacotes de atualização, defina `TAURI_SIGNING_PRIVATE_KEY` com a chave privada de atualização. Sem ela, acrescente `--config '{"bundle":{"createUpdaterArtifacts":false}}'`. No Windows e no Linux o helper vai ao lado do executável com o nome lume-tunnel, sem conflito com um cloudflared instalado no sistema. No Mac ele vai para Contents/Resources e mantém a assinatura da Cloudflare, porque o hash é conferido antes de cada uso. Para distribuição pública no Mac, use certificado Developer ID e notarização.

## Validação reproduzível

Os testes de mídia usam padrões sintéticos e comunicação local. Não acessam a tela ou o microfone do usuário. Os comandos abaixo usam caminhos Unix.

```sh
cargo test --locked --workspace
cargo clippy --locked --workspace --all-targets
cargo build --locked -p lume
cargo build --release --locked -p lume
node --test tests/interface.mjs
npm ci --prefix tests
npm install --prefix tests --no-save playwright@1.63.0
npx --prefix tests playwright install --with-deps chromium
node tests/media.mjs target/release/lume
python3 -m venv .venv
.venv/bin/python -m pip install -r tests/requirements.txt
.venv/bin/python tests/loopback.py target/debug/lume --lan
.venv/bin/python tests/loopback.py target/release/lume
.venv/bin/python tests/loopback.py target/release/lume --stress
xvfb-run -a bash tests/null-audio.sh target/debug/lume target/release/lume
```

`tests/directory.py` cria uma conta, uma sala restrita, fecha e reabre o núcleo e confere a política, o login e a cópia de segurança. `tests/dsp.mjs` compara o módulo WebAssembly com a regra em JavaScript.

O ensaio --lan usa loopback exclusivamente na compilação de depuração. Em release só são aceitos IPv4 privados nesse modo. O teste normal abre 24 clientes e o prolongado abre 64. tests/media.mjs usa libwebrtc para negociar as quatro trilhas com o módulo JavaScript da aplicação. O ensaio Python realiza o transporte e a decodificação com aiortc.

`tests/null-audio.sh` sobe um PulseAudio próprio com saída nula e roda dois testes. `tests/bridge.mjs` confere origem e chave da ponte nativa, preferências e permissões do arquivo, a rede local pelo núcleo com pin errado recusado, aprovação e chat, e a captura em Rust do som de um aplicativo de teste. `tests/browser.mjs` usa o Chromium do Playwright para criar a sala, aprovar uma convidada, compartilhar a tela com o som só do aplicativo escolhido e conferir que a convidada recebe o vídeo e o som. O segundo teste precisa do Playwright e de uma tela, que pode ser o Xvfb. As medições ficam em tests/medicoes.txt.
