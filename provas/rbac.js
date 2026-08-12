/**
 * provas/rbac.js — matriz de autorização da Central, rodada contra o backend vivo.
 *
 * O perfil vem do backend, não deste script: em desenvolvimento o Core resolve o
 * usuário do DEV_TOKEN e o RBAC casa `perfil`/`tipo` com um `code` de central.app.json.
 * Então a prova roda duas vezes, com o backend levantado de dois jeitos:
 *
 *   DEV_USER_ROLE=administrador DEV_USER_EMAIL=admin@local     npm run dev:backend
 *   DEV_USER_ROLE=operador      DEV_USER_EMAIL=operador@local  npm run dev:backend
 *
 * e o perfil esperado entra por argumento:  node provas/rbac.js administrador
 *
 * Cada linha declara o que o perfil PODE e o que NÃO PODE. "Não pode" é provado
 * por 403 — não por ausência de botão na tela.
 */
const BASE = process.env.BASE || "http://localhost:4000";
const TOKEN = process.env.DEV_TOKEN || "dev-local";
const PERFIL = process.argv[2];
const SUF = `R${Date.now().toString(36)}`;

if (!["administrador", "operador"].includes(PERFIL)) {
  console.error("uso: node provas/rbac.js <administrador|operador>");
  process.exit(2);
}

let passou = 0;
const falhas = [];

async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* 204 */ }
  return { status: res.status, body: json };
}
const doc = (r) => {
  const b = r.body || {};
  for (const k of Object.keys(b)) if (k !== "message" && b[k] && typeof b[k] === "object") return b[k];
  return b;
};
function check(nome, cond, detalhe) {
  if (cond) { passou += 1; console.log(`PASS  ${nome}`); }
  else { falhas.push(nome); console.log(`FALHOU ${nome} — ${detalhe}`); }
}

/** Espera autorização: `pode` → qualquer coisa menos 401/403; `!pode` → exatamente 403. */
async function autoriza(nome, pode, method, path, body) {
  const r = await api(method, path, body);
  const negado = r.status === 401 || r.status === 403;
  const ok = pode ? !negado : r.status === 403;
  check(`${pode ? "PODE  " : "NÃO PODE"} ${nome}`, ok, `HTTP ${r.status} ${JSON.stringify(r.body)?.slice(0, 160)}`);
  return r;
}

(async () => {
  console.log(`=== Matriz de autorização — perfil ${PERFIL} ===\n`);

  // 0. o backend concorda que este é o perfil em questão
  const eu = await api("GET", "/auth/validar-token");
  const usuario = eu.body?.usuario ?? doc(eu);
  check(`0. o backend resolveu o perfil como ${PERFIL}`,
    usuario?.roleCode === PERFIL && usuario?.rbacMode === "rbac",
    `roleCode=${usuario?.roleCode} rbacMode=${usuario?.rbacMode} ${JSON.stringify(eu.body)?.slice(0, 200)}`);

  const politica = await api("GET", "/core/rbac");
  check("0b. a política publicada tem os dois perfis, e só o administrador é admin",
    politica.body?.enabled === true
      && politica.body.roles?.map((r) => r.code).sort().join(",") === "administrador,operador"
      && politica.body.roles.find((r) => r.code === "administrador")?.admin === true
      && politica.body.roles.find((r) => r.code === "operador")?.admin === false,
    JSON.stringify(politica.body)?.slice(0, 300));

  const admin = PERFIL === "administrador";

  // 1. leitura dos cadastros — os dois perfis leem
  await autoriza("ler clientes", true, "GET", "/clientes");
  await autoriza("ler produtos", true, "GET", "/produtos");
  await autoriza("ler pedidos", true, "GET", "/pedidos");
  await autoriza("ler itens", true, "GET", "/pedidoitems");
  await autoriza("ler parcelas", true, "GET", "/parcelas");

  // 2. escrita nos cadastros — só o administrador
  const cli = await autoriza("criar cliente", admin, "POST", "/clientes", {
    codigoIntegracao: `CLI-${SUF}`, razaoSocial: `Cliente ${SUF}`, cnpjCpf: `9${SUF}`,
    nomeFantasia: `Fantasia ${SUF}`, email: `${SUF}@ex.com`, estado: "SP", cep: "01310100", omieId: 3792227,
  });
  const prod = await autoriza("criar produto", admin, "POST", "/produtos", {
    codigoIntegracao: `PRD-${SUF}`, codigo: `SKU-${SUF}`, descricao: `Produto ${SUF}`,
    unidade: "UN", ncm: "84713012", valorUnitario: 200, omieId: 4422421,
  });

  // um cliente e um produto que existam nos dois cenários, para as provas de pedido
  const clienteId = doc(cli)?._id ?? (await api("GET", "/clientes?pageSize=1")).body?.results?.[0]?._id;
  const produtoId = doc(prod)?._id ?? (await api("GET", "/produtos?pageSize=1")).body?.results?.[0]?._id;
  check("2b. há cliente e produto para operar", Boolean(clienteId && produtoId), `cliente=${clienteId} produto=${produtoId}`);

  if (clienteId) {
    await autoriza("editar cliente", admin, "PATCH", `/clientes/${clienteId}`, { nomeFantasia: `Tocado por ${PERFIL}` });
  }
  if (produtoId) {
    await autoriza("editar produto", admin, "PATCH", `/produtos/${produtoId}`, { descricao: `Tocado por ${PERFIL}` });
  }

  // 3. operação do pedido — os dois perfis escrevem
  const referencia = async (rota) => (await api("GET", `${rota}?pageSize=1`)).body?.results?.[0]?._id;
  const categoriaId = await referencia("/categorias");
  const contaCorrenteId = await referencia("/contacorrentes");
  check("2c. as referências sincronizadas do Omie são legíveis pelos dois perfis",
    Boolean(categoriaId && contaCorrenteId), `categoria=${categoriaId} conta=${contaCorrenteId}`);

  const ped = await autoriza("criar pedido", true, "POST", "/pedidos", {
    codigoIntegracao: `PED-${SUF}`, clienteId, dataPrevisao: "2026-08-31",
    codigoParcela: "999", qtdeParcelas: 2, categoriaId, contaCorrenteId, consumidorFinal: "S",
  });
  const pedidoId = doc(ped)?._id;
  check("3b. o pedido foi criado", Boolean(pedidoId), JSON.stringify(ped.body)?.slice(0, 200));

  if (pedidoId) {
    await autoriza("lançar item", true, "POST", "/pedidoitems", {
      pedidoId, codigoItemIntegracao: "1", produtoId, quantidade: 1, valorUnitario: 200,
    });
    await autoriza("lançar parcela", true, "POST", "/parcelas", {
      pedidoId, numeroParcela: 1, dataVencimento: "2026-09-10", valor: 200, percentual: 100,
    });
    await autoriza("mover o pedido na esteira", true, "PATCH", `/pedidos/${pedidoId}`, { etapa: "10" });
    await autoriza("excluir o pedido", true, "DELETE", `/pedidos/${pedidoId}`);
  }

  // 3b. integração: ler referência os dois; configurar e sincronizar só o admin
  await autoriza("ler categorias sincronizadas", true, "GET", "/categorias");
  await autoriza("ler contas correntes sincronizadas", true, "GET", "/contacorrentes");
  await autoriza("alterar uma categoria à mão", admin, "POST", "/categorias", {
    codigo: `9.${SUF.slice(-4)}`, descricao: "Categoria inventada",
  });
  await autoriza("configurar as credenciais do Omie", admin, "PUT", "/integracoes/providers/omie/configuration/default", { label: `Tentativa ${PERFIL}` });
  await autoriza("disparar o sincronismo das listas", admin, "POST", "/integracoes/providers/omie/sync-all", {});

  // 4. gestão de acessos — só o administrador
  await autoriza("listar usuários da Central", admin, "GET", "/core/users");
  await autoriza("listar perfis", admin, "GET", "/core/roles");
  await autoriza("convidar usuário", admin, "POST", "/core/users/invitations", {
    email: `convidado-${SUF}@ex.com`, name: "Convidado", roleCode: "operador",
  });

  console.log(`\n=== ${PERFIL}: ${passou} provas passaram, ${falhas.length} falharam ===`);
  if (falhas.length) { console.log(falhas.map((f) => " - " + f).join("\n")); process.exit(1); }
})();
