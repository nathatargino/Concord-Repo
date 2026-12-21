# Configuração da Publicação Automática na Microsoft Store (GitHub Actions)

O workflow [`.github/workflows/electron.yml`](../.github/workflows/electron.yml) já está pronto para publicar automaticamente o `Concord-Store.msix` no **Microsoft Partner Center** sempre que uma tag `v*` for criada — em paralelo com a GitHub Release e o pacote OTA (`concord-web-bundle.zip` + `web-manifest.json`).

## Identidade do Produto (já pré-configurada no projeto)

| Campo | Valor |
| :--- | :--- |
| **Store Product ID (`MSSTORE_APP_ID`)** | `9NKKNDB9VNJ9` |
| **Package/Identity/Name** | `NathSTargino.Concord-VoiceChat` |
| **Package/Identity/Publisher** | `CN=23A8D0D4-5602-4BD4-B2DB-B1D23E5F8436` |
| **Package Family Name (PFN)** | `NathSTargino.Concord-VoiceChat_w1dwfjm8t08qc` |
| **Deep Link da Store** | `ms-windows-store://pdp/?productid=9NKKNDB9VNJ9` |

---

## Passo a Passo para Ativar o Envio Automático (1x apenas)

### 1. Associar um Tenant Microsoft Entra ID (Azure AD) no Partner Center
1. Acesse o [Microsoft Partner Center](https://partner.microsoft.com/dashboard).
2. Clique no ícone de engrenagem (**Configurações da conta / Account settings**) no canto superior direito.
3. Vá em **Tenants** e confirme que sua conta de desenvolvedor está vinculada a um tenant do Microsoft Entra ID (se não estiver, clique em **Associar Azure AD** / **Create**).
4. Anote o **Tenant ID** (`MSSTORE_TENANT_ID`).

### 2. Obter seu Seller ID no Partner Center
1. Em **Configurações da conta** → **Identificadores da conta** (*Legal info* / *Account settings* → *Identifiers*).
2. Copie o **Seller ID** (número identificador do vendedor) → `MSSTORE_SELLER_ID`.

### 3. Criar o App Registration (Service Principal) no Entra ID / Partner Center
1. No Partner Center, vá em **Configurações da conta** → **Gerenciamento de usuários** (*User management*) → aba **Aplicativos do Microsoft Entra** (*Microsoft Entra applications* / *Azure AD applications*).
2. Clique em **Adicionar aplicativo do Microsoft Entra** → **Criar aplicativo do Microsoft Entra** (ex.: nome `Concord-GitHub-Actions`).
3. Atribua a permissão de função **Gerente** (*Manager*) — necessária para criar e submeter novas versões na Store.
4. Após criar, abra o aplicativo recém-criado e clique em **Adicionar nova chave** (*Add new key*):
   - Copie o **Client ID** (Application ID) → `MSSTORE_CLIENT_ID`.
   - Copie imediatamente o **Client Secret** (Valor da chave — só aparece uma vez!) → `MSSTORE_CLIENT_SECRET`.

### 4. Cadastrar os Secrets no GitHub
1. Abra o repositório no GitHub: `nathatargino/Concord-Repo`.
2. Vá em **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
3. Cadastre os 4 secrets abaixo:

| Nome do Secret | Onde obter | Obrigatório |
| :--- | :--- | :---: |
| `MSSTORE_TENANT_ID` | Partner Center → Tenants (GUID do Entra ID) | Sim |
| `MSSTORE_SELLER_ID` | Partner Center → Legal / Identifiers | Sim |
| `MSSTORE_CLIENT_ID` | Partner Center → Microsoft Entra apps → Client ID | Sim |
| `MSSTORE_CLIENT_SECRET` | Partner Center → Microsoft Entra apps → Chave criada | Sim |
| `MSSTORE_APP_ID` | Opcional — o workflow já usa `9NKKNDB9VNJ9` por padrão | Não |

---

## Como o Fluxo Funciona Após Configurado

1. **Atualização de Frontend / Calls / UI / WebRTC (95% dos casos):**
   - Crie e envie a tag `v1.0.XXX` normalmente.
   - O CI gera e publica `concord-web-bundle.zip` + `web-manifest.json` na GitHub Release.
   - **Tanto quem baixou no GitHub quanto quem baixou na Microsoft Store** recebe a nova versão em **segundos** via OTA (verificado por SHA-256 e com rollback automático).
   - O CI também envia o `Concord-Store.msix` automaticamente para o Partner Center em paralelo.
2. **Atualização Nativa Obrigatória (`client/electron/main.ts`, `preload.ts`, Widevine ou Castlabs Electron):**
   - Atualize `minNativeVersion` em [`client/release-meta.json`](../client/release-meta.json) para a nova versão mínima exigida.
   - Se a mudança quebrar compatibilidade de chamadas de voz/Socket.io, incremente `protocolVersion` em [`client/release-meta.json`](../client/release-meta.json) e defina `MIN_PROTOCOL_VERSION` nas variáveis de ambiente do servidor Render.
   - Usuários da Microsoft Store que ainda estiverem com o núcleo antigo verão automaticamente um aviso claro com o botão **"Atualizar na Microsoft Store"** apontando diretamente para `ms-windows-store://pdp/?productid=9NKKNDB9VNJ9`.
