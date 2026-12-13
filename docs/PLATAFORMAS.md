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

### Instalar a primeira versão com verificação

Instale a beta 4 manualmente com o Lume fechado. O instalador do Windows usa a pasta do aplicativo e preserva a pasta do perfil. Em **Configurações → Atualizações**, escolha **Beta** e marque **Baixar atualizações automaticamente**. A preferência existente é mantida. Instalações novas da beta 4 começam no canal Beta com download opcional. Uma versão em Actions ou em rascunho fica fora da lista de atualizações.

O download verificado exige confirmação fora de uma chamada. O aplicativo confere tamanho e SHA-256 novamente antes de abrir o instalador ou descompactador do sistema. Ao mudar de canal o aplicativo descarta o pacote pendente do outro canal. Se a rede falhar, tente de novo. Se a verificação falhar, não use o arquivo. Dados e credenciais ficam separados dos executáveis. Mantenha backup e o último instalador confiável para recuperação manual. Ainda não há rollback automático nem acompanhamento do instalador externo. A verificação do manifesto é independente de Authenticode, Developer ID e notarização.

### Preparar a próxima beta

1. Aumente o número SemVer no Cargo, nos projetos npm, nos geradores de pacotes, na interface e no diagnóstico. Atualize os arquivos de lock e o CHANGELOG. Escolha uma nova versão mesmo ao corrigir uma build que já foi distribuída.
2. Revise o código e avance a branch `release/beta` para o commit desejado. O workflow `packages.yml` executa a matriz de compilação e os testes. Apenas o job de assinatura recebe permissão de emitir um token OIDC. As execuções de pull requests não assinam. Restrinja escrita e exija revisão em `main`, `release/beta` e nos workflows. Proteja também o ambiente `beta` com aprovação antes da distribuição.
3. O job cria em memória um par Ed25519 para essa execução. O manifesto inclui a chave pública, versão, branch, commit, nomes, tamanhos e SHA-256 dos quatro pacotes. O Sigstore assina os mesmos bytes usando a identidade do GitHub Actions e registra a prova no log público. A chave privada nunca vai para o ZIP, para o Git ou para os artefatos. Não é necessário cadastrar segredos de assinatura do atualizador.
4. O cliente valida a assinatura Ed25519 e exige a prova Sigstore ligada ao emissor GitHub Actions, ao ID do repositório, ao arquivo `.github/workflows/packages.yml`, à referência e ao commit. Aceita `main` e, somente para versões beta, `release/beta`. A validação exige acesso à infraestrutura de confiança TUF do Sigstore. Mantenha o relógio do dispositivo correto. Se o serviço estiver indisponível, o download pode ser bloqueado até uma nova tentativa.
5. Para conferir a entrega no Linux x64, extraia os quatro artefatos desktop e o artefato `assinatura` na mesma pasta. Execute `npm ci --prefix desktop --ignore-scripts` e `node tests/signed-upgrade.cjs dist` com a pasta correta. O teste lê os pacotes reais e simula a resposta do Releases e a abertura do instalador. O teste utiliza a lógica nova com o número anterior para permitir o ensaio. A beta 3 distribuída antes deste trabalho não possui essa lógica.
6. Com aprovação para distribuir, prepare uma pré-release de nome `vX.Y.Z-beta.N` apontando para o commit assinado. Anexe exatamente os sete arquivos da mesma execução, sem o ZIP externo de transporte do Actions. Use `Lume-win32-x64.exe`, `Lume-linux-x64.deb`, `Lume-darwin-arm64.zip`, `Lume-darwin-x64.zip`, `manifest.json`, `manifest.sig` e `manifest.sigstore.json`. Após integração na branch principal, a execução manual do workflow em main com a opção de rascunho prepara esses anexos automaticamente para uma nova beta. Revise a versão, os anexos e as notas antes de publicar. O fluxo não publica versões estáveis. Android e iOS seguem os mecanismos das suas lojas.

Referências de implementação — [identidade de workflows no Sigstore](https://docs.sigstore.dev/quickstart/verification-cheat-sheet/), [campos dos certificados Fulcio](https://github.com/sigstore/fulcio/blob/main/docs/oid-info.md) e [OIDC no GitHub](https://docs.github.com/en/actions/reference/security/oidc).

## Infraestrutura e capacidade

O loopback e a LAN não exigem contratação de serviços. O túnel temporário não oferece SLA. Direcionar contas ao mesmo servidor exige hospedagem, TLS, armazenamento e backups. O consumo de upload de tela cresce aproximadamente com a soma dos bitrates negociados pelos espectadores. Por exemplo, quatro espectadores de 10 Mbps exigem até 40 Mbps de vídeo, sem áudio nem overhead. Uma hora a 10 Mbps equivale a 4,5 GB de mídia por fluxo. TURN acrescenta tráfego de relay. Avalie um SFU se o custo de upload, CPU ou fiscalização das trilhas justificar sua operação. Domínio, TURN, hospedagem, certificados de editor e contas das lojas podem ter custos. Nenhum serviço pago foi contratado.
