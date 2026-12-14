# Lume

Converse por voz e vídeo, compartilhe a tela e troque mensagens em salas privadas com seus amigos.

## Baixe o Lume Beta 11

Escolha **um arquivo** para o seu aparelho. Os links abaixo já apontam para os instaladores. Você pode ignorar a lista de arquivos técnicos no fim da página.

| Seu aparelho | Download | Como instalar |
| --- | --- | --- |
| Windows 10 ou 11 de 64 bits | **[Baixar para Windows](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.11/Lume-Windows-64bits-Instalar.exe)** | Abra o instalador e siga as instruções. |
| Mac com chip Apple (M1 ou posterior) | **[Baixar para Mac com chip Apple](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.11/Lume-Mac-Apple-Silicon.dmg)** | Abra o DMG e arraste o Lume para Aplicativos. |
| Mac com processador Intel | **[Baixar para Mac Intel](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.11/Lume-Mac-Intel.dmg)** | Abra o DMG e arraste o Lume para Aplicativos. |
| Ubuntu 24.04 ou Debian 13 de 64 bits | **[Baixar para Linux](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.11/Lume-Linux-Ubuntu-Debian-64bits.deb)** | Abra o pacote DEB no instalador do sistema. |
| Android | **[Baixar APK de teste](https://github.com/TauXLord/Lume/releases/download/v2.0.0-beta.11/Lume-Android-Teste.apk)** | Use o instalador do Android. O app aparece como **Lume Beta 11**. |

**Qual é o meu Mac?** Abra o menu Apple → Sobre Este Mac. Confira se aparece “Chip Apple” ou “Processador Intel”. Os dois instaladores exigem macOS 15 ou superior.

[Página da Beta 11](https://github.com/TauXLord/Lume/releases/tag/v2.0.0-beta.11) · [Todas as versões](https://github.com/TauXLord/Lume/releases)

O Lume está em testes. Se já instalou outra compilação da Beta 11, [leia as orientações antes de reinstalar](https://github.com/TauXLord/Lume/releases/tag/v2.0.0-beta.11#antes-de-instalar). O Windows ainda não tem certificado de editor e o Mac ainda não tem notarização. Respeite os avisos de segurança do sistema. iPhone e iPad ainda não têm instalador público.

## Como começar

1. Abra o Lume, escolha seu nome e salve em **Meu perfil**.
2. Clique em **Criar sala** e depois em **Convidar**. Envie o link em particular.
3. Se você recebeu o link, abra-o e confirme a entrada. O anfitrião pode precisar aprovar seu pedido.
4. Clique em **Compartilhar tela**, escolha o áudio e só então selecione a janela ou o monitor. Verifique o que vai transmitir.

O anfitrião precisa manter o Lume aberto. O vídeo e o áudio usam WebRTC. Na internet, o túnel temporário transporta sinalização, chat e, quando habilitadas, miniaturas. Participantes em conexão direta podem ver o endereço IP uns dos outros.

## Novidades da Beta 11

No Android, você pode escolher a resolução, os FPS e o limite de dados por espectador ao compartilhar a tela. No computador, abra **Áudio e desempenho → Prévias e Discord** para exibir sua atividade. A imagem da tela e a publicação do convite exigem permissões separadas.

[Como testar a Beta 11 e proteger sua privacidade](https://github.com/TauXLord/Lume/blob/v2.0.0-beta.11/docs/BETA11.md)

### Melhorias da Beta 10

A Beta 11 também traz convites com opção de download, perfil sem cadastro, zoom nas transmissões, novo seletor de áudio e atualizações em uma única lista automática. A disponibilidade do som de aplicativos e da captura depende do sistema.

[Novidades](https://github.com/TauXLord/Lume/blob/v2.0.0-beta.11/CHANGELOG.md) · [Compilar e instalar](https://github.com/TauXLord/Lume/blob/v2.0.0-beta.11/docs/PLATAFORMAS.md) · [Dados e backup](https://github.com/TauXLord/Lume/blob/v2.0.0-beta.11/docs/OPERACAO.md) · [Arquitetura e testes](https://github.com/TauXLord/Lume/blob/v2.0.0-beta.11/docs/DESENVOLVIMENTO.md)

## Código-fonte

**[Abrir o código da Beta 11](https://github.com/TauXLord/Lume/tree/v2.0.0-beta.11)** · [Baixar o código em ZIP](https://github.com/TauXLord/Lume/archive/refs/tags/v2.0.0-beta.11.zip)

A branch `main` ainda contém o código da Beta 2. Se você quer instalar o Lume, use a tabela no início da página. Para compilar a Beta 11, use o código da versão `v2.0.0-beta.11`.

[Documentação histórica da Beta 2](https://github.com/TauXLord/Lume/blob/914d7b95cf4b658551400ed76103b6f94beb97e8/README.md)

## Créditos

O núcleo é desenvolvido em Rust, com Tauri no desktop e Capacitor no cliente móvel. Agradecemos a [Samuel](https://github.com/samuel-calobrise) pelo [ícone e pela contribuição de áudio para macOS](https://github.com/TauXLord/Lume/pull/2). O desenvolvimento contou com assistência de **Claude** (Anthropic) e **ChatGPT** (OpenAI).
