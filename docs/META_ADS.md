# Meta Ads — integração real e somente leitura

O pacote `@mcp-marketing/meta-ads` consulta a Meta Marketing API/Graph API diretamente. A implementação não usa campanhas semeadas, métricas fictícias nem fallback para dados de demonstração.

## Configuração

No `.env` do servidor MCP:

```dotenv
META_ACCESS_TOKEN=COLOQUE_O_TOKEN_NO_GERENCIADOR_DE_SEGREDOS
META_AD_ACCOUNT_ID=act_123456789012345
META_API_VERSION=v27.0
META_REQUEST_TIMEOUT_MS=15000
```

- `META_ACCESS_TOKEN`: token de usuário do sistema/usuário com acesso à conta. Não enviar pelo chat, não versionar e não expor no frontend.
- `META_AD_ACCOUNT_ID`: ID numérico da conta, com ou sem o prefixo `act_`.
- `META_API_VERSION`: versão Graph API usada pelo conector; padrão atual do pacote: `v27.0`.
- `META_REQUEST_TIMEOUT_MS`: timeout HTTP, entre 1 e 60 segundos.

Para a primeira fase, conceda somente `ads_read` à conta de anúncios e ao Pixel. O pacote não registra ferramentas de escrita: não cria, pausa, reativa nem altera orçamento de campanhas.

## Ferramentas MCP

| Ferramenta | Uso |
|---|---|
| `test_connection` | Valida token, conta, moeda e fuso horário contra a API real. |
| `list_campaigns` | Lista campanhas e status reais. |
| `list_adsets` | Lista conjuntos, objetivo de otimização, orçamento e atribuição. |
| `list_ads` | Lista anúncios e status efetivo. |
| `get_creative` | Lê texto, CTA, URL e referências de mídia do anúncio. |
| `list_pixels` | Lista Pixels associados e último disparo conhecido. |
| `get_insights` | Consulta investimento, impressões, alcance, cliques, ações e valores por nível e período. |
| `get_recommendations` | Produz recomendações explicáveis, somente leitura, baseadas nos dados retornados pela Meta. |

## Regras de segurança e integridade

1. O token é enviado no cabeçalho `Authorization: Bearer`; nunca é colocado na URL ou retornado nas respostas.
2. Erros de autenticação não incluem token nem corpo sensível da requisição.
3. A paginação é limitada a 500 registros por chamada.
4. Insights retornam moeda e fuso horário da conta; os campos de orçamento brutos da Meta usam unidades monetárias mínimas (por exemplo, centavos em BRL).
5. `META_TEST_MODE=true` usa fixtures locais somente com `NODE_ENV=test`; o servidor rejeita essa opção fora do ambiente de teste. Nunca habilite isso em produção.
6. Ações de conversão da Meta podem se sobrepor. O cálculo de compras escolhe uma única ação canônica (`omni_purchase`, depois `purchase`, depois `offsite_conversion.fb_pixel_purchase`) e nunca soma os tipos.
7. As recomendações não alteram campanhas. Uma recomendação de teste de objetivo não autoriza a mudança da campanha original.
8. Sem credenciais válidas, o servidor falha com erro de configuração/autenticação; não retorna dados de demonstração.

## Validação

```bash
npm run test -w @mcp-marketing/meta-ads
npm run typecheck -w @mcp-marketing/meta-ads
npm run build -w @mcp-marketing/meta-ads
```

A conexão real só pode ser aprovada no ambiente que contém o token autorizado. Os testes automatizados usam respostas simuladas de transporte para verificar paginação, datas, autenticação, proteção do token e cálculo de compras; isso não substitui o teste de conexão com a conta Meta.

## Próxima fase: vendas reais

A atribuição de vendas do PDV exige integração separada com o evento Purchase da Conversions API e o Pixel do site. O mesmo `event_id` (preferencialmente o ID do pedido) deve ser compartilhado entre navegador e servidor para deduplicação. Essa fase precisa do webhook autenticado do PDV, consentimento aplicável e validação de `value`/`currency`; não é ativada por este pacote de leitura.
