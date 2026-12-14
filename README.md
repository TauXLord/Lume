# Lume

Converse por voz e vídeo, compartilhe a tela e troque mensagens em salas privadas com seus amigos.

## [⬇ Baixar a versão mais recente do Lume](https://github.com/TauXLord/Lume/releases)

Abra a primeira versão publicada e escolha o arquivo do seu aparelho. **Não precisa baixar o código-fonte** nem instalar ferramentas de programação.

### Downloads diretos da Beta 9

| Seu aparelho | Baixar | Como instalar |
| --- | --- | --- |
| Windows 10 ou 11 • 64 bits | [Windows](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.9/Lume_2.0.0-beta.9_x64-setup.exe) | Abra o instalador e siga as instruções. |
| Mac • chip Apple M1, M2, M3 ou mais novo | [Mac com chip Apple](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.9/Lume_2.0.0-beta.9_aarch64.dmg) | Abra o arquivo e arraste o Lume para Aplicativos. |
| Mac • processador Intel | [Mac Intel](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.9/Lume_2.0.0-beta.9_x64.dmg) | Abra o arquivo e arraste o Lume para Aplicativos. |
| Ubuntu 24.04 ou Debian 13 • 64 bits | [Linux](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.9/Lume_2.0.0-beta.9_amd64.deb) | Abra o pacote com o instalador do sistema. |
| Android | [APK de teste](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.9/app-debug.apk) | Experimental. Ainda sem distribuição pela loja. |

**Qual é o meu Mac?** Abra o menu Apple e escolha **Sobre Este Mac**. Veja se aparece **Chip Apple** ou **Processador Intel**. Requer macOS 15 ou superior.

O Lume está em testes. O Windows ainda não tem certificado de editor e o Mac ainda não tem notarização. Respeite os avisos de segurança do sistema. iPhone e iPad ainda não têm instalador público.

## Como começar

1. Abra o Lume, escolha seu nome e salve em **Meu perfil**.
2. Clique em **Criar sala** e depois em **Convidar**. Envie o link em particular.
3. Se você recebeu o link, abra-o e confirme a entrada. O anfitrião pode precisar aprovar seu pedido.
4. Clique em **Compartilhar tela**, escolha o áudio e só então selecione a janela ou o monitor. Verifique o que vai transmitir.

O anfitrião precisa manter o Lume aberto. O vídeo e o áudio usam WebRTC. Na internet, o túnel temporário transporta sinalização, chat e, quando habilitadas, miniaturas. Participantes em conexão direta podem ver o endereço IP uns dos outros.

## Em desenvolvimento • Beta 11

No Android, você pode escolher a resolução, os FPS e o limite de dados por espectador ao compartilhar a tela. No computador, abra **Áudio e desempenho → Prévias e Discord** para exibir sua atividade. A imagem da tela e a publicação do convite exigem permissões separadas.

[Como testar a Beta 11 e proteger sua privacidade](docs/BETA11.md)

### Melhorias da Beta 10

A versão em revisão traz convites com opção de download, perfil sem cadastro, zoom nas transmissões, novo seletor de áudio e atualizações em uma única lista automática. A disponibilidade do som de aplicativos e da captura depende do sistema.

[Novidades](CHANGELOG.md) · [Compilar e instalar](docs/PLATAFORMAS.md) · [Dados e backup](docs/OPERACAO.md) · [Arquitetura e testes](docs/DESENVOLVIMENTO.md)

## Créditos

O núcleo é desenvolvido em Rust, com Tauri no desktop e Capacitor no cliente móvel. Agradecemos a [Samuel](https://github.com/samuel-calobrise) pelo [ícone e pela contribuição de áudio para macOS](https://github.com/TauXLord/Lume/pull/2). O desenvolvimento contou com assistência de **Claude** (Anthropic) e **ChatGPT** (OpenAI).
