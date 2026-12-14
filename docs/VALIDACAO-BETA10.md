# Validação da Beta 10

Base da revisão em 14 de dezembro de 2026. O ramo `dev/beta-10` reúne a [Beta 9](https://github.com/TauXLord/Lume/commit/b03a54d1f1bb4288858a69825beee07b7650aae4) e o [trabalho de macOS da main](https://github.com/TauXLord/Lume/pull/2). O áudio por processo foi adaptado ao ciclo de vida do núcleo Tauri. Os componentes e dependências antigos do Electron ficam no histórico.

## Ensaios realizados

- [Compilação intermediária 7d879ff](https://github.com/TauXLord/Lume/actions/runs/49315099938). Passaram 14 testes Rust, Clippy com avisos como erros, 12 testes de interface, DSP, negociação WebRTC, persistência e restauração do diretório de contas, rede local e integração Chromium com PulseAudio. A captura sintética no receptor foi de 320 × 180. A troca da fonte manteve vídeo e áudio. A aprovação do visitante e o zoom de 125% com retorno a 100% foram exercitados.
- Windows x64, Linux amd64 e Android de teste produziram artefatos nesse commit. As assinaturas dos pacotes Windows e Linux foram verificadas novamente com a chave pública do app. A modificação de um byte em cópias dos dois arquivos causou recusa da assinatura.
- No Chromium sem interface gráfica, o teste de convite interceptou a abertura externa, confirmou o destino exato dos downloads, recuperou o convite pelo histórico e pelo link original e permitiu continuar na web. Em 375 × 690, o aviso e as opções ficam visíveis sem rolagem horizontal. O navegador pode ignorar a abertura automática ou pular uma página no histórico. O convite só vale enquanto a sala e o respectivo link estiverem ativos.

## Desempenho observado

O mesmo teste de sinalização em loopback abriu 24 participantes por cerca de 45 segundos, distribuiu 96 mensagens para cada participante, recusou o excedente, reconectou seis pessoas e recusou seis reutilizações de tokens. Na [Beta 9](https://github.com/TauXLord/Lume/actions/runs/49196304321) a mediana foi 0,649 ms e o percentil 95 ficou em 0,852 ms. No commit 7d879ff foram 0,921 ms e 1,821 ms, respectivamente. A segunda execução foi mais lenta. Uma execução em cada máquina virtual, com carga e processador potencialmente diferentes, é insuficiente para atribuir a variação ao código. Esses números medem mensagens locais, sem medir FPS, voz ou latência de jogos.

## Revisão adicional

Os testes de regressão em `tests/interface.mjs` exercitam uma segunda desconexão, a interrupção de uma entre duas fontes de som, valores incompletos de versões anteriores e o retorno ao vídeo e áudio originais se um espectador recusar a substituição. O teste Rust soma a atividade das páginas para bloquear a instalação durante uma chamada. A bateria em `tests/browser.mjs` usa participantes locais, uma câmera e uma tela sintéticas, áudio de teste via PulseAudio e um destino de download interceptado. A falha de permissão e o fim da captura são injetados pelo teste. Execute o workflow no commit a distribuir para conferir o resultado.

## Antes de publicar

Conferir a execução do último commit, inclusive os pacotes Apple, e executar os [testes em aparelhos reais](PLATAFORMAS.md#verificação-com-dispositivos-físicos). Verificar o download e a troca de versão com uma instalação anterior, permissão de captura do Mac, som de outros participantes, webcam simultânea, jogos em primeiro plano e conexões entre celular e desktop. Os pacotes de teste do Android usam assinatura de depuração. O projeto iOS segue voltado ao simulador. Não há validação de captura nativa MediaProjection ou ReplayKit nem distribuição móvel em lojas.

A versão utiliza o fluxo existente de salas temporárias. Nenhum domínio, servidor pago ou serviço novo foi contratado. Rede local e loopback dispensam serviços externos. No modo Internet continuam valendo os limites do túnel temporário e de conexões P2P. Certificados de distribuição, lojas e eventual infraestrutura de retransmissão podem gerar custos futuros. As dependências de preparação adicionais são Pillow para empacotar ícones móveis e cryptography para conferir assinaturas. Nenhuma delas é exigida do usuário final.
