# Dados e operação do Lume

## Perfil local

Use **Meu perfil → Salvar perfil**. Sair de uma chamada não remove o perfil. As contas antigas continuam acessíveis em **Meu perfil → Acessar conta antiga**. O cliente público não oferece cadastro. O banco, a API de contas e os testes que a exercitam foram mantidos para compatibilidade. Um perfil local não comprova identidade entre dispositivos.

## Onde ficam os dados

No desktop, use **Meu perfil → Abrir pasta do Lume**. Faça o backup com o app fechado. O diretório inclui o perfil e as preferências, os dados anteriores, a pasta de execução do túnel quando necessária e, no Windows, os dados do WebView2 da nova janela. O túnel usa a pasta temporária caso a pasta do Lume esteja indisponível. O cofre do sistema, arquivos de instalação, registros do sistema e dados do navegador externo permanecem nos locais que cada plataforma controla. O Lume não varre a pasta Downloads nem apaga instalações portáteis antigas. Não compartilhe sua pasta de dados.


O núcleo Rust abre o banco apenas ao usar uma conta ou política vinculada a ela. No app Tauri e no executável `lume`, o banco fica em `dados/lume.sqlite3` dentro da pasta do Lume: `%APPDATA%\Lume` no Windows, `~/Library/Application Support/Lume` no macOS e `~/.config/Lume` no Linux. É a mesma pasta usada pelas betas em Electron, então contas, políticas e preferências (`ajustes-v2.json`) continuam valendo depois da troca. Para usar um caminho explícito, configure `LUME_DATA` antes de iniciar. Use uma pasta privada por instalação e controle o acesso do usuário do sistema operacional.

O registro cria um par Ed25519. A chave pública codificada em Base64URL identifica a conta. O nome exibido pode mudar. O acesso por senha usa Argon2id com sal aleatório. O diretório registra somente o resumo SHA-256 dos tokens aleatórios de sessão e de recuperação. Cada sessão expira em 30 dias. A recuperação substitui a chave de recuperação e encerra as sessões antigas. Guarde a chave fora do computador. Se perder a senha e a chave, não há recuperação por e-mail.

O banco também contém a chave privada de identidade sem criptografia própria. Proteja o disco, as permissões e os backups. O operador do diretório tem poder sobre essas identidades. No desktop, o login automático guarda somente o token de sessão no cofre do sistema: Gerenciador de Credenciais no Windows, Chaves (Keychain) no macOS e Secret Service (GNOME Chaves, KWallet) no Linux. Sem cofre disponível, a opção avisa e o login vale só até fechar o app. No navegador e no cliente móvel o token fica em memória e é preciso fazer novo login ao reabrir. O nome e as preferências locais podem permanecer no aparelho. Sair de uma chamada só encerra a participação. A exclusão da conta requer senha e confirmação. Limpe também cópias antigas conforme sua política de retenção.

## Diretório compartilhado

O uso local dispensa conta externa. Para usar vários dispositivos e receber solicitações de outras pessoas, todos precisam do mesmo diretório. Configure-o antes de registrar a conta. Uma conta local não migra automaticamente para outro servidor.

1. Crie um usuário de serviço sem privilégios e uma pasta privada em disco persistente. Execute `LUME_DATA=/caminho/privado ./target/release/lume --directory`. O serviço escuta apenas em `127.0.0.1:9771`.
2. Disponibilize exclusivamente `POST /account` por proxy reverso HTTPS com certificado válido. Desative logs de corpos e cache. Limite o corpo a 32 KiB e aplique limites de taxa por origem e por conta no proxy. O limite interno de 20 tentativas de operações sensíveis por minuto é global. Cadastros são abertos. Restrinja o acesso antes de expor o serviço. Não encaminhe as portas administrativas do cliente.
3. No desktop, defina `LUME_DIRECTORY` com a origem HTTPS sem caminho nem barra final. No mobile defina a mesma variável ao gerar o app. Verifique o endereço mostrado em Conta. Use apenas servidores de confiança. A escolha da origem nunca vem de um convite.
4. Para testar um diretório legado existente, use duas contas já registradas. Copie o ID em Conta e solicite amizade. O destinatário aceita ou recusa. A lista é atualizada a cada 30 s. Uma sessão vista nos últimos 75 s indica atividade. O cliente carrega as preferências compartilhadas ao entrar e grava ao confirmar o perfil, concluir os ajustes ou iniciar a chamada. A última gravação prevalece. Os volumes por pessoa e identificadores de hardware ficam no dispositivo.
5. Ao entrar em sala, o diretório assina um desafio aleatório vinculado à origem. Só o ID público e a prova vão para o anfitrião. O servidor da sala não recebe tokens do diretório. A revogação impede obter novas provas. Clientes oficiais detectam sessão expirada na próxima consulta. A autorização de sala já concedida tem ciclo independente. Para afastamento imediato, remova o participante na sala também.

O diretório central é opcional, usa um único SQLite e não oferece replicação. Monitore tamanho, latência das gravações e falhas de autenticação. Em produção, isole as chaves, adicione rotação, auditoria, proteção contra abuso e migração de dados por usuário antes de abrir o cadastro ao público.

## Backup e restauração

1. Execute `lume --backup` com o app fechado. Sem `LUME_DATA`, ele usa a mesma pasta `dados` do app. Em um diretório compartilhado, use exatamente o mesmo `LUME_DATA` do serviço. A API de backup do SQLite cria outro arquivo consistente no mesmo diretório e executa `integrity_check`. Mova a cópia para armazenamento privado criptografado. Agende cópias externas conforme a tolerância à perda e teste uma restauração antes de cada migração.
2. Para restaurar, pare o diretório e o aplicativo. Preserve a pasta original inteira, incluindo WAL e SHM. Crie uma pasta nova e privada e coloque nela uma cópia do backup com o nome `lume.sqlite3`. Não recoloque o WAL antigo. Execute `sqlite3 lume.sqlite3 'PRAGMA integrity_check; PRAGMA foreign_key_check;'`. O esperado é somente `ok`.
3. Revogue sessões antigas antes de voltar a atender usuários com `sqlite3 lume.sqlite3 'DELETE FROM sessions;'` na cópia restaurada. Inicie apontando `LUME_DATA` para a nova pasta. Confira login, identidade e política. Restaurações podem reativar contas e chaves de recuperação antigas. Reconcilie exclusões e mudanças posteriores. Preserve o original até concluir a validação.
4. A migração inicial está em `src/migration.sql` e usa `PRAGMA user_version`. Versões futuras do banco são recusadas. Em caso de falha não apague o banco. Mantenha a versão anterior e restaure uma cópia compatível. Os perfis da beta 2 não eram contas. Cadastre-se no mesmo dispositivo para aproveitar os campos salvos.

## Sala, acesso e privacidade

O anfitrião cria uma instância por processo. Quem possui uma conta conserva a política de uma sala neste computador. A transferência de propriedade altera o cargo, enquanto o processo original continua responsável pela rede e pelo banco. Se ele sair, a sala termina. Os convites vencem junto com o processo. A lista de amigos e bloqueios do anfitrião é obtida na criação. Mudanças nela exigem recriar a sala ou usar a moderação da sala atual. A sessão de mídia volta desligada após reconexão.

| Cargo | Acesso |
| --- | --- |
| Visitante | Participar com convite válido e aprovação conforme o modo |
| Membro | Participar com identidade vinculada e, se tiver cargo atribuído, entrar em modo restrito |
| Moderador | Aprovar e recusar, trancar, apagar mensagens, remover e restringir níveis inferiores |
| Administrador | Também configurar sala, convites e desbanimento |
| Proprietário | Também atribuir cargos e transferir a administração principal |

Todos os modos exigem convite válido. A opção automática admite inclusive visitantes. A opção por convite e conta exige prova válida. Em Amigos, os demais pedidos passam pela fila. Antes de ativar o modo restrito, atribua cargos de membro ou superiores às contas desejadas. Uma pessoa bloqueada pode tentar usar outra conta ou entrar de forma anônima se isso for permitido. Para grupos sensíveis use a lista restrita.

O endereço reflete o túnel real, o IPv4 selecionado ou o loopback. O código no fragmento tem 96 bits aleatórios e um apelido opcional. Um único convite fica vigente por vez. A troca cancela a fila. O servidor limita tentativas inválidas globalmente, valida novamente a validade ao aprovar e conta entradas efetivas. O resumo público da página de convite inclui nome da sala, modo e lotação. Evite conteúdo sensível no nome. Na LAN o código L2- inclui também a impressão digital TLS e continua maior. Abra a página e use Abrir no Lume instalado. O sistema pode pedir confirmação. Sem app, use o navegador ou mantenha a página aberta durante a instalação.

A sinalização valida a hierarquia, o acesso e os estados de microfone, câmera e tela. O anfitrião continua sendo uma parte confiável. A mídia trafega entre pares via WebRTC com DTLS-SRTP. O servidor não fiscaliza os pacotes diretos de um cliente modificado. Aplique remoção em caso de abuso. Um SFU com autorização por trilha seria necessário para controle estrito de transporte. O chat não tem criptografia ponta a ponta. O túnel e o anfitrião processam a sinalização. Nomes e categorias de dispositivo são autodeclarados.

## Vídeo e diagnóstico

A trilha de tela usa teto de altura para preservar o formato de fontes ultrawide. Em 16:9 os alvos vão de 854 × 480 a 3840 × 2160. Nativa não impõe dimensão. O emissor nunca solicita escala maior que a origem. Na rede, o teto de bitrate por espectador continua sujeito à adaptação. O modo de recepção reduzida usa a prévia de até 360p e 15 FPS. O teto de 120 FPS é experimental. Se a API negar algum limite, confira o valor efetivo antes de anunciar qualidade.

O WebRTC negocia codecs disponíveis nas duas pontas. H.264 é candidato para interoperabilidade e aceleração móvel, VP9 e AV1 podem reduzir a banda com maior custo de processamento sem aceleração. H.265 depende dos navegadores, drivers, licenciamento e decodificadores. A aplicação não força codec e não distribui um encoder HEVC adicional. Verifique o codec efetivo e o indicador de eficiência energética quando exposto. Este indicador isolado não comprova uso de GPU.

O painel amostra estatísticas a cada dois segundos enquanto aberto. A adaptação anterior continua ativa durante a chamada. O histórico contém até 60 amostras. Mbps mede milhões de bits por segundo, MB/s mede milhões de bytes por segundo e MB é o volume acumulado por fluxo RTP ativo. Contadores recomeçam em novas conexões. A CPU e a memória vêm do núcleo Rust e incluem o próprio processo do app e seus filhos, como o WebView2 no Windows. No macOS os processos do WebKit não são filhos e ficam de fora. No Linux, com a sala no navegador, a conta é só do Lume, sem o navegador. O tempo de buffer não mede a latência total de ponta a ponta. O relatório não guarda SDP, candidatos ICE, tokens, nomes ou chat.
