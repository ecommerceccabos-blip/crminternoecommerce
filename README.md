# Karine Hub

Crie um sistema interno de Gestão Financeira, Pedidos e BI para e-commerce (Mercado Livre, Shopee e Vendas Manuais) com banco de dados no Lovable Cloud e foco na robustez da estrutura, conciliação e cálculos de lucro real (Custo G3). Adote um visual direto, minimalista e limpo (sem desperdício de tokens com animações decorativas), priorizando tabelas, parsers confiáveis e lógica de negócio.

1. Autenticação e Acesso:
- Login inicial com as credenciais fixas:
  * Usuário/Login: loja ccabos
  * Senha: kecommerce
- Manter sessão ativa no navegador após login.

2. Motor de Importação e Sincronização Inteligente (Anti-duplicação):
- Upload de arquivos .xlsx para Mercado Livre e Shopee (use como base os dois modelos de planilhas anexados).
- Ao subir uma nova planilha, identifique novos cancelamentos: se a venda já existia no sistema e na nova planilha o status mudou para cancelado/reembolsado/devolvido, atualize o status existente no sistema e aplique os estornos/taxas.
- Identifique vendas repetidas por ID único para bloquear duplicações quando subir planilhas mais completas ou sobrepostas.
- Mapeamento:
  * Mercado Livre (aba 'Vendas BR', cabeçalho linha 6, ignora linhas 1 a 5): N.º de venda (ID único), Data de venda, Descrição do status, SKU, Título do anúncio, Unidades, Receita por produtos (BRL), Tarifa de venda e impostos (BRL), Tarifas de envio (BRL), Descontos e bônus, Cancelamentos e reembolsos (BRL), Custo por diferenças nas medidas e no peso, Venda por publicidade, Comprador, CPF, Documento, Cidade, Estado, CEP.
  * Shopee (aba 'orders', cabeçalho linha 1): ID do pedido (ID único), Data de criação do pedido, Status do pedido, Nº de referência SKU, Nome do Produto, Quantidade, Valor Total, Taxa de comissão líquida, Taxa de serviço líquida, Taxa de transação, Taxa de Envio Reversa, Descontos do vendedor, CPF do Comprador, Nome do destinatário, Cidade, UF, CEP.

3. Financeiro e DRE Gerencial:
- Custos de perdas com frete reverso e outras taxas operacionais exigidas pela plataforma.
- Custos de publicidade (anúncios pagos/ADS).
- Faixa superior com DRE:
  * Faturamento Bruto
  * Ticket Médio
  * Número de Vendas Totais
  * Faturamento Líquido de Vendas (Bruto menos cancelamentos)
  * Deduções Operacionais (comissões da plataforma, taxas de transação, fretes normais e frete reverso)
  * Bonificações e Receitas Adicionais
  * Custo G3 (Mercadoria Vendida / CMV)
  * Investimento em Publicidade (ADS)
  * Lucro Final e Margem (%)

4. Tela Inicial: Dashboard "Prévia Executiva do Mês":
- Gráficos e indicadores com layout limpo:
  1- Clientes por CPF ou CNPJ (Finalidade de Compra: B2C vs B2B)
  2- Faturamento Bruto e Cancelamentos (para acompanhar o líquido)
  3- Vendas por Região e Estado (UF)
  4- Fluxo de Vendas por Dias da Semana (Seg a Dom)
  5- Participação por Plataforma (Mercado Livre vs Shopee vs Manual)
  6- Top 10 Mais Vendidos
  7- Mapa do Brasil com pins/pontos nas cidades compradoras

5. Lista de Pedidos e Detalhes da Venda:
- Tabela com busca por ID, cliente, CPF/CNPJ, SKU e filtros por canal, status e período.
- Ao abrir uma venda (drawer lateral), exibir detalhamento financeiro completo e permitir adicionar/editar Observação (para motivo de cancelamento, nota fiscal ou pedido interno).

6. Gestão de Custo G3 (CMV) e Venda Manual:
- Tabela de custos por SKU para alimentar o cálculo de Custo G3 e Lucro Final automaticamente.
- Formulário ágil de venda manual (direta/WhatsApp/balcão).

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/3f02efa0-64c1-4ec9-9cd9-8e89d63fa684).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
