# Histórico do Lume

## 2.0.0-beta.4 em revisão

- Atualizador desktop com par Ed25519 temporário por execução, prova Sigstore do workflow e conferência do tamanho e SHA-256 antes de abrir o pacote.
- Nova consulta ao trocar de canal ou ativar o download automático. Descarte de pacotes incompatíveis com o canal e nova tentativa após falha de integridade.
- Compilação assinada de teste em release/beta. Ensaio de atualização com artefatos reais e transporte simulado, sem publicação automática.
- Instale a beta 4 manualmente uma vez. A beta 3 distribuída não tem a cadeia de confiança necessária.

## 2.0.0-beta.3

- Cadastro opcional e sessões independentes da sala, com recuperação, contatos, bloqueio e cópia de segurança.
- Permissões e configuração salvas por identidade do anfitrião. Aprovação manual por padrão, com entrada automática configurável.
- Convites menores com apelido, limite, validade, rotação e protocolo de abertura do aplicativo.
- Quarta trilha WebRTC para câmera, troca de fonte, prévia espelhada, resolução nativa, QHD, UHD, limite de bitrate e 120 FPS experimental.
- Efeitos sintetizados, preferências de movimento, painel técnico e indicação de dispositivo.
- Geração dos clientes Android e iOS, testes do PR, pacotes de desenvolvimento e verificação de manifesto assinado.

A beta 3 altera a sinalização. Use clientes da mesma geração. A atualização de instalações da beta 2 requer a primeira instalação manual. Os arquivos de relatório e hashes da beta 2 documentam somente aquela versão.

## 2.0.0-beta.2

Base importada no commit 7377f11. Inclui voz, texto, tela com assinaturas seletivas, áudio por processo, TLS em rede local e túnel temporário.
