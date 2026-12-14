# Compilação, instalação e atualizações

## Desktop

O app desktop usa Tauri 2: o núcleo Rust roda dentro do próprio processo e a sala aparece no WebView do sistema (WebView2 no Windows, WKWebView no macOS). No Linux o WebKitGTK não tem WebRTC, então uma janela GTK pequena fica aberta e a sala abre no navegador padrão. Nenhuma janela recebe a IPC do Tauri: a página conversa só com o núcleo, por um WebSocket no loopback protegido pela chave do anfitrião.

Compile em máquina nativa. Use Rust estável com os alvos da máquina e `wasm32-unknown-unknown`, Node 24 (somente para a CLI do Tauri), Python 3.12 e Git.

| Destino | Ferramentas | Limites de validação |
| --- | --- | --- |
| Windows 10/11 x64 | Visual Studio Build Tools com MSVC e Windows SDK. O instalador NSIS baixa o WebView2 se faltar. | Áudio por processo depende da build do sistema (20348 ou mais nova). Exigir Authenticode antes da divulgação pública. |
| macOS 15+ Intel e Apple Silicon | Xcode Command Line Tools. | Assinatura ad hoc, sem Developer ID nem notarização. Não contorne o Gatekeeper. |
| Debian 13 ou Ubuntu 24.04 x64 | `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`, `libdbus-1-dev`. Instale com `sudo apt install ./Lume-Linux-Ubuntu-Debian-64bits.deb`. | Use PipeWire/PulseAudio com `pulseaudio-utils`. A captura no Wayland depende do portal do navegador. |

```sh
rustup target add wasm32-unknown-unknown
cargo test --locked --workspace
python3 scripts/helper.py <alvo, por exemplo x86_64-pc-windows-msvc>
cd desktop && npm ci && npx tauri build --target <alvo> --config tauri.helper.json
```

O `helper.py` baixa o cloudflared 2026.12.0 e confere o SHA-256 fixado em `src/tunnel.rs`. Os instaladores ficam em `target/<alvo>/release/bundle`. O banco e as preferências ficam fora do pacote, na pasta do Lume.

## Android e Apple

O projeto móvel usa Capacitor 8 e o mesmo HTML, CSS, WebRTC, sinalização, chat, preferências e controles de sala. O empacotamento usa esbuild. Os diretórios nativos e o bundle são gerados a partir dos pacotes fixados e de `mobile/prepare.mjs`. Faça alterações permanentes no gerador ou em módulos próprios versionados. Não apague um projeto nativo com alterações locais.

```sh
python3 -m pip install Pillow==11.3.0
npm ci --prefix mobile
npm --prefix mobile run prepare:mobile
```

Se for usar contas, defina `LUME_DIRECTORY` antes do segundo comando. Use uma origem HTTPS confiável sem caminho. O cliente sem essa configuração entra como visitante. Repita a geração após cada alteração web. O cliente móvel abre convites do túnel de internet, sem abrir portas locais. A criação da sala continua no desktop. O microfone, a câmera e o áudio são controlados pelo WebView. Notificações locais de mensagem são opcionais e dependem da execução do processo. O login móvel dura enquanto o cliente permanecer em memória. Não há armazenamento de senha no pacote.

### Android

- Instale Android Studio, JDK 21, SDK Android 36, platform-tools e build-tools compatíveis. Configure ANDROID_HOME e JAVA_HOME. O mínimo do projeto é API 24. Teste em aparelho físico com Android System WebView atualizado, câmera, microfone e fone Bluetooth. O emulador não cobre roteamento e suspensão reais.
- Na pasta `mobile/android`, rode `./gradlew assembleDebug` ou `gradlew.bat assembleDebug`. O arquivo fica em `app/build/outputs/apk/debug/app-debug.apk`. Use `adb install -r app/build/outputs/apk/debug/app-debug.apk` somente em dispositivo de desenvolvimento autorizado. A chave de debug dos runners pode mudar entre builds. Não desinstale uma versão com dados importantes sem backup.
- O APK de teste **Lume Beta 11** usa `app.lume.mobile.beta11` para coexistir com as Betas 10 e 10.1. Cada instalação tem perfil, permissões e preferências próprios. Se o Android abrir o convite no app antigo, copie e cole o convite de internet dentro do Lume Beta 11. O identificador de produção continua `app.lume.mobile`.
- Na sala, abra **Câmera**, escolha frontal ou traseira, toque em **Ver prévia**, autorize o acesso e confirme em **Enviar vídeo à sala**. Se o vídeo não abrir, confira as permissões ou escolha **Modo compatível** (CameraX, alvo de 480p e até 15 FPS). Alguns aparelhos exigem desligar a câmera antes de trocar a lente.
- Toque em **Compartilhar tela → Continuar no Android** e autorize a captura. Prefira um aplicativo específico quando o sistema oferecer essa opção. Na tela inteira, mensagens e notificações também podem ficar visíveis. Use **Parar transmissão** no Lume ou o controle do Android para encerrar. A notificação pode depender da permissão de notificações.
- MediaProjection exige uma nova autorização por sessão. Um serviço de primeiro plano recebe o vídeo em memória e entrega os quadros ao WebView local, com um quadro bruto ou até quatro comprimidos pendentes por fonte e sem gravar arquivos. A tela preserva a proporção. A [qualidade disponível](BETA11.md) depende de MediaCodec, WebCodecs, da taxa de atualização e da temperatura. O WebView precisa aceitar mensagens ArrayBuffer. O áudio interno é opcional a partir do Android 10 e depende da permissão de cada aplicativo de origem. O microfone continua independente. O Android pode suspender a câmera, o microfone ou o WebView em segundo plano. Conteúdo protegido pode ficar preto.
- Valide em aparelho físico a rotação, a saída da sala, a revogação pelo sistema, a troca para outro app, o consumo de bateria, o bloqueio do telefone e uma chamada com outro dispositivo. O teste em `tests/android-video.mjs` usa exclusivamente o emulador descartável do CI e dois pares WebRTC locais.
- Para distribuição, reserve o ID definitivo, configure keystore e alias fora do Git, incremente versionCode, execute `./gradlew bundleRelease` com a configuração de assinatura, valide o AAB e a política de dados no Play Console e use uma faixa interna. Não distribua o APK de debug como versão pública.

### iOS e iPadOS

- Use macOS com Xcode e SDK compatíveis com Capacitor 8, Swift Package Manager e uma equipe Apple. O projeto gerado tem alvo mínimo iOS 15, famílias iPhone e iPad. Abra `mobile/ios/App/App.xcodeproj`. O teste automatizado executa uma compilação sem assinatura para o simulador.
- No Xcode, confirme o Bundle ID, equipe e perfis de provisionamento. Conecte aparelho autorizado, selecione App e use Run. Valide câmera frontal e traseira, privacidade do microfone, orientação, alto-falante, Bluetooth e recuperação após bloqueio. O Info.plist inclui as descrições de câmera e microfone e o esquema lume.
- Para compartilhar outros aplicativos faltam a extensão de transmissão ReplayKit, App Group, assinatura da extensão, ponte das amostras de áudio e vídeo e tratamento de interrupções. Chamadas em segundo plano exigem integração de sessão de áudio e testes de suspensão. Não declare permissões de background sem implementar o uso correspondente.
- Para distribuição futura, gere o Archive assinado em hardware Apple, valide no Organizer, faça upload para App Store Connect e use TestFlight antes da revisão da loja. O atualizador desktop não se aplica aos clientes móveis.

### Links de aplicativo

O esquema é `lume://join/` seguido do endereço completo do convite codificado com encodeURIComponent. A origem e o formato continuam validados. O sistema pode exigir gesto do usuário. O registro de protocolo não prova a identidade de um app. Nunca inclua senhas ou tokens de sessão. Para App Links e Universal Links é preciso controlar uma origem HTTPS fixa, publicar os arquivos de associação com a impressão real da assinatura Android e o Team ID Apple, incluir os entitlements e implementar a resolução dos códigos nessa origem. Os nomes de túnel atuais são temporários e não oferecem essa garantia.

## Atualizações e CI

O app consulta as versões do repositório três segundos depois de abrir, a cada seis horas e no botão de atualização. O app escolhe por SemVer a maior versão pública na consulta, incluindo betas. A janela mostra separadamente a versão instalada e a disponível. Rascunhos e versões antigas são ignorados. A consulta vai somente ao GitHub.

O download usa o atualizador oficial do Tauri. Cada pacote vem com uma assinatura minisign feita no CI, e o app confere essa assinatura com a chave pública gravada em `desktop/tauri.conf.json` antes de instalar. O app também recusa endereços fora de `github.com/TauXLord/Lume/releases`. A instalação só acontece fora de uma chamada e depois do clique em Instalar. O Windows abre o instalador e fecha o Lume. O macOS troca o app e reabre. O Linux pede a senha do sistema para instalar o `.deb`.

### Primeira instalação

Quem usa as betas em Electron instala a versão Tauri manualmente uma vez. As contas, políticas e preferências continuam, porque a pasta de dados é a mesma. Depois disso as próximas versões chegam pelo próprio app.

### Publicar uma nova versão

1. Uma única vez, cadastre o segredo `TAURI_SIGNING_PRIVATE_KEY` em **Settings → Secrets and variables → Actions** com o conteúdo da chave privada de atualização. Sem ele os instaladores são gerados, mas sem os pacotes de atualização. Guarde uma cópia da chave fora do computador: perder a chave impede atualizar as instalações existentes.
2. Aumente a versão em `Cargo.toml`, `desktop/Cargo.toml`, `desktop/tauri.conf.json`, `desktop/package.json`, `mobile/package.json`, `mobile/prepare.mjs` e no `CHANGELOG.md`.
3. Crie e envie uma tag `vX.Y.Z-beta.N` no commit desejado, ou abra **Actions → Lume → Run workflow**, escolha o ramo e preencha a versão (`vX.Y.Z-beta.N`, igual à do app). O workflow testa, gera os instaladores, os pacotes assinados, o APK de teste e cria um **rascunho** de pré-lançamento com `latest.json` e `SHA256SUMS.txt`.
4. Confira os links de instalação, substitua os atalhos da versão anterior no README e teste a atualização em cada sistema. Publique apenas com autorização após a revisão. Ao publicar, o GitHub cria a tag no commit do rascunho. Só então o atualizador enxerga a versão.

O empacotamento usa Python 3.12 com `cryptography==46.0.3` e confere as quatro assinaturas minisign antes de gerar `latest.json`. Cada artefato de entrada deve estar em uma pasta própria dentro de `packages`. Execute `python scripts/release.py packages dist` em cópias temporárias, pois o programa move arquivos para a nova pasta `dist`. O job de preparação disponibiliza `Downloads-Lume` sem publicar uma versão. A publicação é independente da criação de rascunho.

## Verificação com dispositivos físicos

- Windows e macOS 15 ou superior, iniciar na versão anterior e atualizar sem chamada. Conferir nome, foto, volume, dados de contas antigas, atalhos e uma só instalação no local escolhido. Testar com chamada ativa e esperar bloqueio da instalação.
- No Mac, permitir gravação de tela e áudio do sistema em Privacidade e Segurança. Testar som de janela, seleção por aplicativo e som do sistema. Se a janela do app não oferecer captura, usar **Abrir sala no navegador** antes de entrar e manter o Lume aberto. A seleção por aplicativo continua usando o núcleo local. Escolher um navegador compatível e evitar incluir o próprio navegador na mistura.
- Conferir no diagnóstico os FPS da fonte e do envio com o mesmo jogo em primeiro plano, vídeo, monitor, limite de FPS, resolução e rede. Comparar as betas nas mesmas máquinas. O pedido de prioridade não reserva a GPU. Conferir áudio, atrasos e uso de CPU com webcam mais tela, troca de fontes e transmissão em 1440p e 2160p.
- Testar convite HTTPS com e sem aplicativo instalado. Confirmar que a aba perde o foco ao abrir o app, que o clique em **Continuar na web** cancela a contagem e que a sala ainda exige confirmação. A detecção é uma tentativa. Se a troca de aplicativo ou um aviso do navegador interromper a contagem, use o botão de download.

## Infraestrutura e capacidade

O loopback e a LAN não exigem contratação de serviços. O túnel temporário não oferece SLA. Direcionar contas ao mesmo servidor exige hospedagem, TLS, armazenamento e backups. O consumo de upload de tela cresce aproximadamente com a soma dos bitrates negociados pelos espectadores. Por exemplo, quatro espectadores de 10 Mbps exigem até 40 Mbps de vídeo, sem áudio nem overhead. Uma hora a 10 Mbps equivale a 4,5 GB de mídia por fluxo. TURN acrescenta tráfego de relay. Avalie um SFU se o custo de upload, CPU ou fiscalização das trilhas justificar sua operação. Domínio, TURN, hospedagem, certificados de editor e contas das lojas podem ter custos. Nenhum serviço pago foi contratado.
