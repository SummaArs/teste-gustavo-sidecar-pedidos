# Teste Gustavo Sidecar Pedidos

Central Oon declarativa gerada com `create-central-oon`.

## Fronteira arquitetural

- `central.app.json` declara identidade, `appKind`, módulos, capabilities e compatibilidade com o OonCore;
- `backend/central.domain.json` declara models e regras do domínio;
- `frontend/central.ui.json` declara telas, formulários, grids e esteiras;
- `backend/central.config.js` fica reservado a extensões excepcionais de runtime;
- `frontend/src/main.tsx` é um bootstrap gerado e não deve transformar manifestos.

Autenticação, shell, roteamento, RBAC, metadata, CRUD, páginas genéricas e infraestrutura pertencem ao OonCore.

## Documentação e conformidade

```bash
npm run ooncore:docs        # sincroniza .ooncore/
npm run ooncore:docs:check  # valida versão/hash do cache local
npm run ooncore:conformance # valida a fronteira da Central
npm run check               # executa os gates locais
```

A pasta `.ooncore/` é um cache regenerável da documentação publicada no pacote. Não edite `context.generated.md` manualmente.

## Rodando

```bash
npm install
npm run check

cd backend && cp .env.example .env && npm install && npm run dev
cd ../frontend && cp .env.example .env && npm install && npm run dev
```

Em desenvolvimento, configure o mesmo valor em `DEV_TOKEN` no backend e `VITE_DEV_TOKEN` no frontend. A validação do token local é fornecida pelo Core; não implemente `auth.verifyToken` na Central.

## Perfis de acesso

A política vive em `central.app.json` → `rbac`. Cada model diz em `crud.permissions` qual permissão o Core cobra para ler e para escrever.

| | Administrador | Operador |
| --- | :-: | :-: |
| Ler clientes, produtos, pedidos, itens e parcelas | ✅ | ✅ |
| Criar e editar clientes e produtos | ✅ | — |
| Criar pedido, lançar itens e parcelas, mover na esteira | ✅ | ✅ |
| Gerenciar usuários e convites da Central | ✅ | — |

Duas coisas que o contrato do Core impõe e valem saber:

- **`DELETE` usa a mesma guarda do `write`** (`core/factories/modelRouter.js`). Quem escreve pedido também apaga pedido. O que segura exclusão indevida são as regras de `deleteProtection` do `central.process.json`, não o perfil.
- **A tela não esconde os botões de escrita das coleções.** O grid genérico só olha `list.builtInActions`, nunca as permissões do usuário. O operador enxerga "Novo registro" em Clientes e leva 403 do backend ao usar. A fronteira de segurança é o backend — e ela está provada.

Para rodar como cada perfil em desenvolvimento, o Core casa `DEV_USER_ROLE` com o `code` do perfil:

```bash
DEV_USER_ROLE=administrador DEV_USER_EMAIL=admin@local npm run dev:backend
```

O vínculo perfil↔usuário fica gravado por e-mail em `oon_core_user_access`; troque também o `DEV_USER_EMAIL` ao trocar de perfil.

## Provas

```bash
npm run provas:xref           # cruza central.process.json com central.domain.json
npm run provas:adversariais   # 20 provas de regra de negócio (exige o perfil administrador)
npm run provas:rbac           # matriz de autorização; rode uma vez por perfil
```

## Evoluindo a Central

1. Declare domínio e fórmulas em `backend/central.domain.json`.
2. Declare telas em `frontend/central.ui.json`.
3. Use validações, triggers, hooks, mappings e regras somente para comportamento específico do negócio.
4. Execute `npm run check` antes de abrir o PR.

O OonCore implementa como a aplicação funciona; a Central declara o que pertence ao negócio.
