# Compilação, instalação e canais

## Desktop

Compile em máquina nativa. Use Node 24, npm, Rust estável com Cargo, Python 3.12, compilador C e Git. O cliente usa Electron 45.7.0. O instalador depende de uma distribuição Electron extraída com links simbólicos corretos.

| Destino | Ferramentas e instalação | Limites de validação |
| --- | --- | --- |
| Windows x64 | Visual Studio Build Tools com MSVC e Windows SDK, NSIS 3 no PATH. Abra o EXE verificado com o usuário atual. | Testar em Windows 10/11. Áudio por processo depende da build do sistema. Exigir Authenticode antes da divulgação pública. |
| macOS 15+ Intel e Apple Silicon | Xcode Command Line Tools, Node e Rust da arquitetura alvo. Extraia o ZIP, mova Lume.app para Aplicativos e conceda as permissões necessárias. | A assinatura local não fornece identidade de editor. Exigir Developer ID e notarização. Não contorne o Gatekeeper. |
| Debian 13 ou Ubuntu 24.04 x64 | build-essential, pkg-config, dpkg-dev e ambiente gráfico. Execute `sudo apt install ./Lume-linux-x64.deb`. | Mantenha o sandbox ativo. Use PipeWire/PulseAudio e pulseaudio-utils. A captura Wayland depende do portal. |

Na raiz de uma cópia limpa, em cada sistema, execute os comandos abaixo. No Windows use o interpretador Python instalado. O empacotador exige uma pasta de estágio nova.

```sh
cargo test --locked
cargo build --locked --release
npm ci --prefix desktop --ignore-scripts
node desktop/node_modules/electron/install.js
npm ci --prefix scripts --ignore-scripts
python3 scripts/bundle.py
```

O resultado vai para `dist`. O script prepara `build`, obtém o cloudflared 2026.12.0 e confere a identidade do binário pelo hash já fixado no núcleo. O empacotamento usa a lista de arquivos permitidos em `scripts/stage.py`, ASAR e fuses. O banco e o perfil ficam fora do pacote. Valide a reinstalação no sistema de destino com uma conta de ensaio, comparando ID público, políticas e preferências antes e depois. Preservar os mesmos identificadores e diretório de dados é essencial.

## Android e Apple

O projeto móvel usa Capacitor 8 e o mesmo HTML, CSS, WebRTC, sinalização, chat, preferências e controles de sala. O empacotamento usa esbuild. Os diretórios nativos e o bundle são gerados a partir dos pacotes fixados e de `mobile/prepare.mjs`. Faça alterações permanentes no gerador ou em módulos próprios versionados. Não apague um projeto nativo com alterações locais.

```sh
npm ci --prefix mobile
npm --prefix mobile run prepare:mobile
```

Se for usar contas, defina `LUME_DIRECTORY` antes do segundo comando. Use uma origem HTTPS confiável sem caminho. O cliente sem essa configuração entra como visitante. Repita a geração após cada alteração web. O cliente móvel abre convites do túnel de internet, sem abrir portas locais. A criação da sala continua no desktop. O microfone, a câmera e o áudio são controlados pelo WebView. Notificações locais de mensagem são opcionais e dependem da execução do processo. O login móvel dura enquanto o cliente permanecer em memória. Não há armazenamento de senha no pacote.

### Android

- Instale Android Studio, JDK 21, SDK Android 36, platform-tools e build-tools compatíveis. Configure ANDROID_HOME e JAVA_HOME. O mínimo do projeto é API 24. Teste em aparelho físico com Android System WebView atualizado, câmera, microfone e fone Bluetooth. O emulador não cobre roteamento e suspensão reais.
- Na pasta `mobile/android`, rode `./gradlew assembleDebug` ou `gradlew.bat assembleDebug`. O arquivo fica em `app/build/outputs/apk/debug/app-debug.apk`. Use `adb install -r app/build/outputs/apk/debug/app-debug.apk` somente em dispositivo de desenvolvimento autorizado. A chave de debug dos runners pode mudar entre builds. Não desinstale uma versão com dados importantes sem backup.
- O manifesto registra acesso à internet, microfone e câmera opcionais, ajustes de áudio e o esquema lume. O plugin de notificações solicita permissão conforme o Android. Para captura do sistema ainda é preciso implementar MediaProjection, consentimento em cada sessão, serviço em primeiro plano com os tipos necessários e desligamento no callback de revogação. Áudio interno depende das permissões do aplicativo capturado. O WebView sozinho não garante esses recursos.
- Para distribuição, reserve o ID definitivo, configure keystore e alias fora do Git, incremente versionCode, execute `./gradlew bundleRelease` com a configuração de assinatura, valide o AAB e a política de dados no Play Console e use uma faixa interna. Não distribua o APK de debug como versão pública.

### iOS e iPadOS

- Use macOS com Xcode e SDK compatíveis com Capacitor 8, Swift Package Manager e uma equipe Apple. O projeto gerado tem alvo mínimo iOS 15, famílias iPhone e iPad. Abra `mobile/ios/App/App.xcodeproj`. O teste automatizado executa uma compilação sem assinatura para o simulador.
- No Xcode, confirme o Bundle ID, equipe e perfis de provisionamento. Conecte aparelho autorizado, selecione App e use Run. Valide câmera frontal e traseira, privacidade do microfone, orientação, alto-falante, Bluetooth e recuperação após bloqueio. O Info.plist inclui as descrições de câmera e microfone e o esquema lume.
- Para compartilhar outros aplicativos faltam a extensão de transmissão ReplayKit, App Group, assinatura da extensão, ponte das amostras de áudio e vídeo e tratamento de interrupções. Chamadas em segundo plano exigem integração de sessão de áudio e testes de suspensão. Não declare permissões de background sem implementar o uso correspondente.
- Para distribuição futura, gere o Archive assinado em hardware Apple, valide no Organizer, faça upload para App Store Connect e use TestFlight antes da revisão da loja. O atualizador desktop não funciona nos clientes móveis.

### Links de aplicativo

O esquema é `lume://join/` seguido do endereço completo do convite codificado com encodeURIComponent. A origem e o formato continuam validados. O sistema pode exigir gesto do usuário. O registro de protocolo não prova a identidade de um app. Nunca inclua senhas ou tokens de sessão. Para App Links e Universal Links é preciso controlar uma origem HTTPS fixa, publicar os arquivos de associação com a impressão real da assinatura Android e o Team ID Apple, incluir os entitlements e implementar a resolução dos códigos nessa origem. Os nomes de túnel atuais são temporários e não oferecem essa garantia.

## Atualizações e CI

A consulta ao GitHub ocorre três segundos após a inicialização do cliente desktop, a cada seis horas e no botão de atualização. O canal estável considera tags vX.Y.Z e o beta inclui vX.Y.Z-beta.N. Rascunhos e downgrades são ignorados. O GitHub recebe a consulta de versões. O diretório de usuários não participa do download.

1. O responsável pela distribuição deve gerar um par Ed25519 **fora do repositório**. A chave pública PEM fica em `LUME_UPDATE_PUBLIC_KEY`, uma variável do GitHub incorporada no empacotamento. A chave privada PEM fica no segredo `LUME_UPDATE_PRIVATE_KEY` do ambiente protegido beta, acessível apenas ao job de assinatura. Configure revisores e restrição de branch. Não reutilize chaves de conta.
2. Use a mesma versão no Cargo, desktop, mobile, empacotadores, interface e diagnóstico. Os testes de pull request compilam o núcleo, validam WebRTC e tentam montar o APK. O workflow adicional monta os pacotes desktop e o simulador Apple quando o código relevante muda. Os artefatos de CI expiram e podem exigir login no GitHub.
3. Após revisão e incorporação em main, a execução manual de Pacotes com a opção de rascunho cria somente uma pré-release em rascunho. Exige aprovação nos testes e as duas chaves. O script de manifesto confere a assinatura com a chave pública antes de entregar os quatro arquivos, manifest.json e manifest.sig. Não existe publicação automática de versão estável.
4. O cliente verifica a assinatura antes do download, confere destino, versão, tamanho e SHA-256 e repete a verificação antes de abrir o arquivo. Um erro de download descarta a pasta parcial. Sem chave pública, só há consulta das versões. Os testes usam chaves efêmeras. Não foi realizada atualização real entre releases.
5. O download automático é opcional. A instalação é confirmada fora de chamadas e delegada ao instalador ou descompactador do sistema. Progresso da instalação nativa e rollback automático ainda não estão disponíveis. Preserve o pacote anterior e o backup de dados para recuperação manual. A assinatura do manifesto não substitui certificados de editor nem notarização.

## Infraestrutura e capacidade

O loopback e a LAN não exigem contratação de serviços. O túnel temporário não oferece SLA. Direcionar contas ao mesmo servidor exige hospedagem, TLS, armazenamento e backups. O consumo de upload de tela cresce aproximadamente com a soma dos bitrates negociados pelos espectadores. Por exemplo, quatro espectadores de 10 Mbps exigem até 40 Mbps de vídeo, sem áudio nem overhead. Uma hora a 10 Mbps equivale a 4,5 GB de mídia por fluxo. TURN acrescenta tráfego de relay. Avalie um SFU se o custo de upload, CPU ou fiscalização das trilhas justificar sua operação. Domínio, TURN, hospedagem, certificados de editor e contas das lojas podem ter custos. Nenhum serviço pago foi contratado.
