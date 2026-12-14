# Como testar a Beta 11

Estes pacotes são de desenvolvimento. Preserve sua instalação e os [dados locais](OPERACAO.md) antes de testar. O APK **Lume Beta 11** fica separado das Betas 10 e 10.1 e começa com um perfil próprio. O instalador de computador pode atualizar a instalação existente.

## Compartilhar pelo Android

1. Entre em uma sala, abra **Compartilhar tela** e comece com 720p, 30 FPS e 0 Mbps (automático). Em uma conexão estável, teste 1080p a 60 FPS. Cada espectador aumenta o upload.
2. Marque **Incluir áudio de jogos e aplicativos** somente se quiser compartilhar o som. Autorize a captura no Android. Mesmo ao mostrar só uma janela, outros aplicativos podem ser ouvidos. O microfone tem controle separado.
3. Confira o formato da captura no Lume. Use **Diagnóstico** com alguém assistindo para comparar o solicitado e o efetivamente enviado. Para encerrar, use **Parar transmissão** ou o controle do Android.

A resolução é um teto para o lado menor, com lado maior limitado a 3840 pixels. A opção nativa respeita esses limites. O Lume não amplia a imagem original. 4K e 120 FPS são experimentais. O aparelho, o WebView, o codificador WebRTC, o receptor e a rede podem reduzir a qualidade.

Em aparelhos compatíveis com Android 10 ou superior, a captura de alta demanda pode passar por MediaCodec em hardware e WebCodecs para evitar transferir grandes quadros crus ao WebView. O WebRTC ainda codifica o envio. Essa etapa adicional pode aumentar a latência, e o ganho líquido precisa ser medido em aparelhos físicos. O modo alternativo usa quadros RGBA, até 1080p a 30 FPS ou 720p a 60 FPS em 16∶9. Há reduções adicionais para aparelhos com pouca memória e sob aquecimento grave.

O áudio interno usa AudioPlaybackCapture, exclui o próprio Lume e depende do que cada app autoriza. O Android pode bloquear mídia protegida ou suspender o WebView em segundo plano. Esta versão não adiciona ReplayKit ao iPhone ou iPad.

## Prévias e Discord

Abra **Áudio e desempenho → Prévias e Discord** dentro da sala. Os controles começam desligados.

- **Imagem para quem está na sala** envia uma miniatura sem som a cada dois minutos. Escolha Oculta, Desfocada ou Visível. O desfoque pode deixar partes da tela reconhecíveis. A preferência é salva localmente. Uma sala hospedada em uma versão antiga não recebe essas imagens.
- **Mostrar atividade e duração** requer o Discord de computador aberto na mesma sessão. A atividade muda ao entrar em chamada, usar a câmera, assistir ou transmitir. Ao compartilhar a tela, o Discord recebe o tipo **Assistindo** e a descrição **🔴 Transmitindo a tela ao vivo**. Para o espectador, a descrição é **Assistindo a uma transmissão**. A contagem de participantes é opcional. O perfil privado do Lume impede a divulgação no Discord. A opção de imagem dentro da sala é independente.
- **Publicar convite** permite que pessoas com acesso ao perfil usem o link conforme as regras da sala. O botão de assistir abre o convite e não inicia o vídeo sozinho. Para invalidar um link já copiado, renove o convite na sala. Para publicar o novo link, autorize novamente.
- **Publicar a prévia desta transmissão** exige uma imagem habilitada e uma tela em transmissão. Só o anfitrião de uma sala de internet destrancada pode publicar imagem ou convite. A autorização da imagem termina ao mudar de fonte ou parar. Qualquer pessoa com o endereço da imagem pode acessá-la enquanto estiver disponível. Cópias externas podem persistir. O Discord controla se, onde e quando a imagem e os botões aparecem.

Em **Rich Presence → Recursos de arte**, envie [o ícone oficial](../Lume.icon/Assets/Lume.png) com a chave `lume`. O Lume solicita essa arte estática quando não há uma imagem pública selecionada. A imagem de apresentação 1024 × 576 do portal é para convites nativos do Discord. O botão com o link do Lume abre o endereço de entrada da sala e não cria um convite nativo do Discord.

A prévia é uma imagem de atividade experimental. O Lume não envia o vídeo ao Discord. O aplicativo móvel pode enviar prévias para a sala, mas ainda não publica atividade no Discord.

## Funcionamento e validação

O núcleo Rust conversa com o cliente Discord por IPC local. O Application ID público do Lume é `1582104647492042813`. A variável `LUME_DISCORD_APP_ID` permite testar outro cadastro. Não use token, senha ou Client Secret. A atividade não inclui nomes de pessoas, título da janela ou texto do chat. Ao sair ou desativar, o núcleo solicita a remoção. O indicador de atividade enviada confirma uma resposta local. Verifique a apresentação em outra conta com permissão para ver o perfil.

O anfitrião guarda em memória apenas a última miniatura por transmissor, JPEG de até 384 pixels no lado maior e 24.000 caracteres com a codificação. A validade máxima é de 150 segundos. O link público usa uma chave aleatória independente do convite, trocada a cada imagem, pelo túnel temporário já usado pela sala. Não exige domínio próprio, armazenamento remoto ou servidor adicional.

Para repetir os testes, siga [as instruções de compilação](PLATAFORMAS.md), rode `node --test tests/interface.mjs tests/mobile-video.mjs` e `cargo test --workspace --locked`. O fluxo do GitHub também executa a sala em navegadores e a captura Android em emulador descartável. A simulação do IPC do Discord testa o protocolo, sem acesso a uma conta. A validação em aparelho físico deve incluir rotação, aquecimento, autonomia, redes diferentes, áudio permitido e bloqueado, encerramento pelo sistema e troca entre câmera e tela. Não use imagens pessoais nesses testes.
