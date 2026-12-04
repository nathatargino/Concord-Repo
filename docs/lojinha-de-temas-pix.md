# Lojinha de Temas do Concord

Os temas já disponíveis no Concord e os temas gratuitos da loja são grátis. O tema **Anime Neko Sakura** é o único pago no momento e custa **R$ 0,20** (20 centavos).

A Lojinha fica em **Hub Concord → Navegação → Lojinha de Temas**. Cada tema pode ser testado por até cinco minutos. Ao encerrar ou atingir o limite, o tema que estava ativo antes do teste é restaurado. Temas grátis são adicionados à biblioteca local; temas pagos são liberados depois da confirmação do Pix e podem então ser adicionados à biblioteca.

## Catálogo e arquivos

O catálogo e os preços estão em `server/src/themeShop.ts`; a apresentação e as prévias ficam em `client/src/components/ThemeShop.tsx`. Mantenha o mesmo `id` e preço em centavos nos dois lugares. Os JSONs grátis ficam em `client/public/themes/`. O JSON de Anime Neko Sakura está em `server/theme-shop-assets/tema-neko-sakura.json` e deve ser enviado ao bucket privado do Supabase `theme-themes` com esse mesmo nome. O backend só entrega links assinados de 90 segundos para compras confirmadas.

Para adicionar um tema ao catálogo, crie um JSON usando `client/public/concord-theme-example.json` como modelo. Preserve as mesmas chaves em `preview.dark/light` e `tokens.dark/light`, acrescente os metadados no catálogo da interface e no servidor, e publique o arquivo no destino indicado. Os tokens de superfície devem usar `rgba()` quando o wallpaper precisar aparecer através da interface.

## Ativar pagamento Pix

1. No projeto Supabase do Concord, execute `supabase/theme_shop.sql` no SQL Editor.
2. Crie o bucket de Storage `theme-themes` como **privado** e envie para ele os arquivos JSON premium de `server/theme-shop-assets/`.
3. A aplicação **ConcordTemas** já foi criada no Mercado Pago (ID `5883632309341429`, Checkout API / Payments, Brasil). No painel, gere ou copie as credenciais de teste para validar a integração. Configure Webhooks para o evento de pagamentos (`payment`) e copie a assinatura secreta.
4. Configure as variáveis listadas em `server/theme-shop.env.example` no ambiente privado do servidor. `SUPABASE_SERVICE_ROLE_KEY`, `MP_ACCESS_TOKEN` e `MP_WEBHOOK_SECRET` não podem ser publicadas como variáveis `VITE_*`, no cliente ou no repositório.
5. Publique o backend com HTTPS e configure `PUBLIC_SERVER_URL` com sua URL pública. A URL do webhook será `https://SEU_BACKEND/api/theme-shop/webhook`.
6. Cadastre essa URL em Webhooks no Mercado Pago e habilite o evento **Payments** primeiro no ambiente de teste e depois no de produção.
7. Faça uma compra de teste, confirme a notificação e a liberação do tema, e só então altere o servidor para as credenciais de produção.

O backend cria o Pix pela API de pagamentos do Mercado Pago (`POST /v1/payments`, `payment_method_id: pix` e `X-Idempotency-Key`). Ele valida a assinatura `x-signature` com `x-request-id`, consulta o pagamento diretamente no Mercado Pago e confere status, referência do pedido, valor e moeda antes de registrar a compra. A tela acompanha o status do pedido mesmo que o usuário feche a janela de pagamento.

Até que as credenciais sejam configuradas, a loja e o teste de cinco minutos funcionam, mas o checkout informa que está pendente de configuração e não processa pagamentos reais.
