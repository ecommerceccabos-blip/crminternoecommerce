<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->
- Compact complement sheet (sale id + METRAGEM + Pedido G3, no SKU) only updates existing orders with those two fields, never inserts; avoids creating fake sales.
- Repeat-customer flag is recomputed by DB function recompute_repeat_customers() after every import (first sale per CPF/CNPJ is not repeat); sheet 'Recompra' column is overridden. Why: sheets don't always mark it.
- Keep region-only destinations in the existing state field and resolve them through shared sales-geography helpers; both executive views use the same map to avoid guessing a specific city or state.

- Order listing uses database-generated import_position, immutable on updates; inserts stay in parser order so reimports never reshuffle historical rows.
- Store sheet METRO G3 separately as g3_unit_cost; total_meters represents LANCE and must never hold unit prices.
- DRE takes orders and SKU costs; through 2025 ADS is the automatic 10% on ad-marked sales and platform ADS records stay isolated to the ADS screen, while from 2026 on the DRE uses the monthly ad_expenses entered on the ADS screen and per-sale 10% no longer applies, preventing double counting.
- Cancelled sale (outside locked 2024) keeps gross, refunds = gross, and platform/shipping/reverse/other fees, discounts, bonuses and G3 cost are zero (g3_unit_cost null); result is always R$ 0. This replaces the old "conta como a planilha" rule where cancelled G3 counted.
- Padrão 2026/2027+: importação (marketplace ou manual/interna) só inclui informação nova — campo já cadastrado nunca é sobrescrito/alterado/excluído, só campo vazio/zero é completado — EXCEÇÃO: data/hora sempre prevalece da planilha (atualiza sale_date da venda cadastrada/pré-cadastro, todos os pacotes; data assumida/inválida não sobrescreve; 2024/2025 blindados intocados); EXCEÇÃO (2026-12-17): planilha PODE cancelar venda já cadastrada — cancelada limpa em todos os pacotes (bruto mantido, estorno = bruto, taxas/frete/cupom/bônus/Custo G3 zerados, resultado R$ 0), blindados 2024/2025 intocados; cancelada nova entra normal; planilha antiga nunca descancela. Novo Pedido aceita "#número" ou só número, fecha ao salvar.
- NF-e série automática por plataforma (só exibição, invoice_number gravado não muda, sem campo de série): Mercado Livre série 02, Shopee série 04, formato "123456 · Série 02"; manual sem plataforma fica sem série até a planilha completar o canal.
- Prévia do Mês: botão "Novo Pedido" normal no cabeçalho, ao lado do seletor do mês (voltou ao formato anterior em 2026-12-16, sem botão grande ao lado da Meta e sem blocos compactos); Fechamento Anual sem esse botão. Só exibição, somas do DRE intactas.
- Pedidos: painel normal sempre cor normal, sem linha vermelha. Botão "COM PROBLEMA (N)" sempre vermelho com contador; venda com problema SAI do painel normal (que mostra só sem problema) e fica só dentro do botão, aí sim linha vermelha suave + selo com o motivo; corrigiu, volta ao painel normal; DRE do topo continua somando tudo (normal + problema), sem mudar números (sem Custo G3 efetivo, negativa, sem SKU, sem LANCE, sem NF-e, sem Pedido G3) para ajuste manual; sem problema, cor normal. COM PROBLEMA, VENDA NEGATIVA e Sem Custo G3 só contam de 2026 em diante — 2024/2025 blindados (só falta nome dos cabos) nunca entram nesses contadores/listas e aparecem normalmente no painel; cancelada limpa R$ 0 não é problema. Conforme corrige, a venda sai da lista sozinha (filtro recalcula); apertando de novo, volta ao painel normal.
- Prévia do Mês sem o aviso "SKU(s) sem Custo G3 cadastrado — o lucro está superestimado" (pedido dele em 2026-12-16); aviso continua em Pedidos e no Fechamento Anual.
- Novo Pedido layout (print dele em 2026-12-16): ao lado do Custo G3 fica o Nº Pedido G3; embaixo fica a NF-e (com o aviso da série automática ML 02/Shopee 04), depois Observação.
- Margem/meta negativas: gordura < 0 nunca mostra 0,0% — margem = gordura/líquido (bruto/líquido 0 e gordura < 0 = -100,0%); Meta Mensal com gordura < 0 mostra % atingido = gordura/meta (ex. -16.466/150.000 = -11,0%), faltam = meta - bruto; gordura >= 0, % normal bruto/meta.
- Fundo geral do painel (print dele em 2026-12-16): quadriculado pontilhado bem clarinho/sutil, linhas e pontinhos laranja bem leves sobre fundo claro (classe .app-bg em styles.css, aplicada no layout autenticado); cards/tabelas continuam sólidos (bg-card) para não prejudicar a leitura.
- Prévia do Mês: caixinha "Nº do pedido" ao lado do botão Novo Pedido (pedido dele em 2026-12-16) — digita o número da venda com ou sem #, Enter/Buscar abre o Drawer daquela venda para completar algo rápido; busca em todas as vendas (não só no mês) por Nº da venda, Pedido G3 ou NF-e, exato ou trecho final do número, com ou sem # (ex.: 62521 acha o Pedido G3); não achou avisa claro; mesmo número em vendas distintas abre a mais recente avisando.
- Novo Pedido LANCE: sem números rápidos embaixo do campo (removidos a pedido dele em 2026-12-16) — só o campo de metragem digitado.
- Venda abre como card/modal centralizado na frente da tela (não painel lateral), com Nº Pedido G3 em destaque no topo junto do número da plataforma (pedido dele em 2026-12-16).
- Custo G3 por pacote (2026-12-16): custo do pacote = preço do metro × LANCE × quantidade do pacote (qtd 2 × 100 m = 200 m); total da venda = soma dos pacotes. Taxas/frete/cupom/bônus/estorno descontam uma vez só na venda geral. Bruto digitado na correção manual (venda manual ou campo Bruto editado no Drawer) é o bruto de 1 pacote: bruto total gravado/exibido = bruto × quantidade total de pacotes (668,85 × 2 = 1.337,70), independente do LANCE de cada rolo (rolos do mesmo SKU com LANCE diferente multiplicam igual; só o Custo G3 soma metro × LANCE × qtd de cada pacote); conta visível no Drawer; venda manual reabre com o campo dividido pelo total de pacotes para não multiplicar duas vezes; bruto de planilha de plataforma sem edição não multiplica (já é o total). Total G3 gravado vence; blindados 2024/2025 sem fallback novo.
- Metragem total exibida (2026-12-16): Pedidos coluna "LANCE TOTAL (m)", card da venda (linha "Metragem total" + m por pacote) e DRE (sub do Integração G3) mostram soma LANCE × quantidade dos pacotes (qtd 2 × 100 m = 200 m); custo final usa o METRO G3 gravado no pacote quando não há total gravado, mesmo sem cadastro de preços carregado (3,45 × 200 m = R$ 690).
- Fluxo de edição de pedidos (2026-12-17): abrir card centralizado de verdade na tela (inset-0 + margin auto, sem deslocamento) → editar (incluir E excluir pacotes) → Salvar alterações fecha automaticamente e volta à tela principal → campo de pesquisa limpa sozinho após salvar (caixinha da Prévia do Mês e busca de Pedidos); fechar sem salvar não limpa a pesquisa; pacote bloqueado por colisão de chave mantém o card aberto para corrigir.
- Excluir pacote (2026-12-16): card da venda e Novo Pedido têm "Excluir pacote" com confirmação; pacote gravado só sai do banco ao salvar (antes dá para desfazer), último pacote avisa que a venda inteira será excluída; blindados 2024/2025 sem excluir.
- Novo Pedido print do G3 (2026-12-17): botão "Enviar print do G3" OU colar o print com Ctrl+V na tela (igual ao chat; texto colado segue normal) lê a imagem no navegador (OCR tesseract.js via CDN, sem chave, imagem não sai do aparelho), preenche só o reconhecido (Nº venda, data, SKU, quantidade, LANCE, NF-e, Pedido G3 no 1º pacote) e mostra prévia com miniatura para conferir antes de salvar; nunca salva sozinho; OCR sem reconhecer nada avisa claro e não mexe nos campos. Formato real "Espelho do Pedido de Venda": Venda Número 062528.0 = Pedido G3 62528, Data Entrada =16/12/26, linha Qtde/Interno/Fábrica/UN (10 104095E CONDUCAB M) = LANCE 10 m com quantidade 1 e SKU 104095, Observações #2000020222908022 | 000.006.540/02 = venda + NF-e/série (série só na prévia; exibição continua automática ML 02/Shopee 04). Print também extrai dados do cliente (2026-12-17): nome (sem código interno), endereço, bairro, cidade/UF, CEP e CPF/CNPJ (rótulo "CNPJ (MF)" até para CPF — tipo sai dos dígitos; documento grava só dígitos) — aparecem na prévia e em campos editáveis "Cliente (do print do G3)" só quando reconhecidos; ao salvar, nome/documento/doc_type/cidade/UF/CEP gravam nos campos do pedido e endereço/bairro vão na observação (sem campo próprio); a "Cidade" do transporte/ponto de coleta nunca é a cidade do cliente.

- Novo Pedido salvar fecha SEMPRE (2026-12-17, urgente): sucesso ou número já cadastrado (duplicidade) fecha a tela, limpa campos e a busca da tela pai, com toast; nunca fica aberto com dados do pedido anterior; erro real do banco aparece na tela e só ele mantém aberto.
- Novo Pedido DOIS prints separados (2026-12-17): "1 · Print G3" (dados internos já programados) e "2 · Print plataforma (ML/Shopee)" (nº venda, título, SKU, quantidade, cliente/cidade/UF/CEP/CPF-CNPJ e dinheiro total da venda: bruto, taxas — Shopee soma comissão+serviço+transação —, frete, cupom, bônus, estorno, outras taxas, envio reverso, só o visível/rotulado, nunca inventa); colar Ctrl+V detecta Espelho G3 × plataforma ou usa o último botão; os dois mesclam no mesmo pedido, prévia separada para conferir, campos editáveis, nunca salva sozinho; salvar grava dinheiro uma vez só no 1º pacote (demais zerados) e título no 1º pacote; planilha depois só completa o vazio.
- Novo Pedido APENAS colar informações (2026-12-17): sem upload/botão de arquivo; duas áreas clicáveis "Colar print G3" e "Colar print plataforma" — clicar foca a área e Ctrl+V cola a imagem (OCR) ou texto copiado reconhecido, cada área no seu leitor; prévia para conferir, nunca salva sozinho.
- Novo Pedido colar nas Observações (2026-12-17, substitui duas áreas): ao abrir, Observações no topo já focado é o ÚNICO lugar de colar (Ctrl+V print G3 e/ou plataforma, um de cada vez, ou texto reconhecido); detecta e mescla gerando o pedido completo preenchido para conferir; sem upload e sem áreas separadas; texto comum cola como observação; nunca salva sozinho.
- Novo Pedido simplificado (2026-12-17, substitui instruções anteriores): sem opção/instrução de upload ou envio de print; apenas quadro "NOVO PEDIDO" tipo observações para colar tudo com Ctrl+V (imagem/texto), interpretar e preencher venda/SKU/quantidade/LANCE/NF-e/Pedido G3/cliente/plataforma/dinheiro; apresentar campos editáveis para conferência e só finalizar por ação dele, nada salva automaticamente.
