/**
 * provas/omie.js — a integração com o Omie, provada ponta a ponta.
 *
 * Sobe um Omie de mentira que fala o protocolo real, aponta a instância do Core
 * para ele e exercita o caminho inteiro: teste de conexão, sincronismo das três
 * listas, envio do pedido e reenvio. Nada aqui é simulado do lado da Central —
 * quem monta o corpo, enfileira, tenta de novo e grava o retorno é o Core.
 *
 *   npm run dev:backend           # perfil administrador
 *   npm run provas:omie
 */
const { subir } = require("./omie-de-mentira");

const BASE = process.env.BASE || "http://localhost:4000";
const TOKEN = process.env.DEV_TOKEN || "dev-local";
const PORTA = Number(process.env.PORTA_OMIE || 4010);
const SUF = `O${Date.now().toString(36)}`;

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
const lista = (r) => r.body?.results ?? [];
function check(nome, cond, detalhe) {
  if (cond) { passou += 1; console.log(`PASS  ${nome}`); }
  else { falhas.push(nome); console.log(`FALHOU ${nome} — ${detalhe}`); }
}

(async () => {
  const omie = await subir(PORTA);
  console.log(`=== Integração Omie, provada contra ${omie.baseUrl} ===\n`);

  try {
    // 1. configuração da instância
    const config = await api("PUT", "/integracoes/providers/omie/configuration/default", {
      label: "Omie de mentira",
      active: true,
      environment: "homologation",
      baseUrl: `${omie.baseUrl}/api/v1`,
      appKey: omie.credenciais.appKey,
      appSecret: omie.credenciais.appSecret,
    });
    check("1. a instância aceita credenciais e URL base", config.status < 400, `HTTP ${config.status} ${JSON.stringify(config.body)?.slice(0, 200)}`);

    const teste = await api("POST", "/integracoes/providers/omie/configuration/default/test");
    const testeOk = teste.status < 400 && JSON.stringify(teste.body).includes("true");
    check("2. teste de conexão passa (ListarClientes de 1 registro)", testeOk, `HTTP ${teste.status} ${JSON.stringify(teste.body)?.slice(0, 200)}`);

    // credencial errada tem de falhar: senão o teste acima não prova nada
    await api("PUT", "/integracoes/providers/omie/configuration/default", { appSecret: "segredo-errado" });
    const testeRuim = await api("POST", "/integracoes/providers/omie/configuration/default/test");
    check("2b. com segredo errado, o teste de conexão falha",
      testeRuim.status >= 400 || !JSON.stringify(testeRuim.body).includes('"success":true'),
      `HTTP ${testeRuim.status} ${JSON.stringify(testeRuim.body)?.slice(0, 200)}`);
    await api("PUT", "/integracoes/providers/omie/configuration/default", { appSecret: omie.credenciais.appSecret });

    // 2. sincronismo das três listas
    const sync = await api("POST", "/integracoes/providers/omie/sync-all", {});
    check("3. sync-all executa as três listas", sync.status < 400, `HTTP ${sync.status} ${JSON.stringify(sync.body)?.slice(0, 300)}`);

    const categorias = lista(await api("GET", "/categorias?pageSize=200"));
    const contas = lista(await api("GET", "/contacorrentes?pageSize=200"));
    const condicoes = lista(await api("GET", "/condicaopagamentos?pageSize=200"));
    check("4a. categorias chegaram", categorias.length === omie.catalogo.CATEGORIAS.length,
      `${categorias.length} de ${omie.catalogo.CATEGORIAS.length}`);
    check("4b. contas correntes chegaram", contas.length === omie.catalogo.CONTAS_CORRENTES.length,
      `${contas.length} de ${omie.catalogo.CONTAS_CORRENTES.length}`);
    check("4c. condições de pagamento chegaram", condicoes.length === omie.catalogo.CONDICOES_PAGAMENTO.length,
      `${condicoes.length} de ${omie.catalogo.CONDICOES_PAGAMENTO.length}`);

    // o mapeamento tem de interpretar, não só copiar
    const totalizadora = categorias.find((c) => c.codigo === "1.01");
    const folha = categorias.find((c) => c.codigo === "1.01.03");
    const desativada = categorias.find((c) => c.codigo === "2.99.99");
    check("5a. categoria totalizadora entra como não selecionável",
      totalizadora?.selecionavel === false && totalizadora?.totalizadora === "S",
      JSON.stringify(totalizadora));
    check("5b. categoria de lançamento entra selecionável", folha?.selecionavel === true, JSON.stringify(folha));
    check("5c. categoria inativa no Omie entra inativa aqui", desativada?.status === "inativo", JSON.stringify(desativada));
    const contaEncerrada = contas.find((c) => c.codigo === 11850367);
    check("5d. conta encerrada entra inativa", contaEncerrada?.status === "inativo", JSON.stringify(contaEncerrada));
    check("5e. condição 999 chegou com a descrição do Omie",
      condicoes.find((c) => c.codigo === "999")?.descricao === "Parcelamento personalizado",
      JSON.stringify(condicoes.find((c) => c.codigo === "999")));

    // sincronizar de novo não duplica
    await api("POST", "/integracoes/providers/omie/sync-all", {});
    const categoriasDepois = lista(await api("GET", "/categorias?pageSize=200"));
    check("6. sincronizar duas vezes não duplica (upsert pela chave externa)",
      categoriasDepois.length === categorias.length, `${categoriasDepois.length} vs ${categorias.length}`);

    // 3. um pedido de verdade, usando as referências sincronizadas
    const cli = doc(await api("POST", "/clientes", {
      codigoIntegracao: `CLI-${SUF}`, razaoSocial: `Cliente ${SUF}`, cnpjCpf: `12345678${SUF}`.slice(0, 14),
      nomeFantasia: `Fantasia ${SUF}`, email: `${SUF}@ex.com`, estado: "SP", cep: "01310100",
    }));
    const prod = doc(await api("POST", "/produtos", {
      codigoIntegracao: `PRD-${SUF}`, codigo: `SKU-${SUF}`, descricao: `Produto ${SUF}`,
      unidade: "UN", ncm: "84713012", valorUnitario: 200,
    }));
    check("7a. cliente e produto criados sem omieId (ainda não existem no Omie)",
      Boolean(cli._id && prod._id) && !cli.omieId && !prod.omieId, `${cli.omieId} / ${prod.omieId}`);

    const ped = doc(await api("POST", "/pedidos", {
      codigoIntegracao: `PV-${SUF}`, clienteId: cli._id, dataPrevisao: "2026-08-31",
      codigoParcela: "999", qtdeParcelas: 2,
      categoriaId: folha._id, contaCorrenteId: contas.find((c) => c.codigo === 11850365)._id,
      consumidorFinal: "S",
    }));
    check("7b. o pedido referencia categoria e conta corrente do Omie", Boolean(ped._id), JSON.stringify(ped)?.slice(0, 200));

    await api("POST", "/pedidoitems", { pedidoId: ped._id, codigoItemIntegracao: "1", produtoId: prod._id, quantidade: 1, valorUnitario: 200 });
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 1, dataVencimento: "2026-09-10", valor: 100, percentual: 50 });
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 2, dataVencimento: "2026-10-10", valor: 100, percentual: 50 });

    const comCodigos = doc(await api("GET", `/pedidos/${ped._id}`));
    check("8. os códigos que o Omie exige vieram das referências, não digitados",
      comCodigos.codigoCategoria === "1.01.03" && Number(comCodigos.codigoContaCorrente) === 11850365,
      `categoria=${comCodigos.codigoCategoria} conta=${comCodigos.codigoContaCorrente}`);

    // 4. antes da etapa 50, não sai
    const cedo = await api("POST", `/omie/pedidos/${ped._id}/enviar`);
    check("9. pedido fora da etapa 50 não é enviado", cedo.status === 422, `HTTP ${cedo.status} ${JSON.stringify(cedo.body)?.slice(0, 160)}`);

    for (const etapa of ["10", "20", "30", "40", "50"]) {
      const r = await api("PATCH", `/pedidos/${ped._id}`, { etapa });
      if (r.status >= 400) { check(`9b. subir até a etapa ${etapa}`, false, JSON.stringify(r.body)?.slice(0, 200)); break; }
    }
    const na50 = doc(await api("GET", `/pedidos/${ped._id}`));
    check("10. na etapa 50 a esteira marca o envio como Pendente",
      na50.etapa === "50" && na50.statusEnvioOmie === "Pendente", `etapa=${na50.etapa} status=${na50.statusEnvioOmie}`);

    // 5. o envio
    omie.limpar();
    const envio = await api("POST", `/omie/pedidos/${ped._id}/enviar`);
    const depois = doc(await api("GET", `/pedidos/${ped._id}`));
    check("11. o envio conclui e grava o id do Omie",
      envio.status < 400 && depois.statusEnvioOmie === "Enviado" && Number(depois.omieId) > 0,
      `HTTP ${envio.status} status=${depois.statusEnvioOmie} omieId=${depois.omieId} msg=${depois.omieMensagem}`);

    // cliente e produto foram criados no Omie por arrasto, e o id voltou para cá
    const cliDepois = doc(await api("GET", `/clientes/${cli._id}`));
    const prodDepois = doc(await api("GET", `/produtos/${prod._id}`));
    check("12. cliente e produto foram incluídos no Omie e receberam omieId",
      Number(cliDepois.omieId) > 0 && Number(prodDepois.omieId) > 0,
      `cliente=${cliDepois.omieId} produto=${prodDepois.omieId}`);

    // 6. o corpo que chegou do outro lado do fio
    const incluirPedido = omie.chamadas("IncluirPedido");
    check("13a. o Omie recebeu exatamente um IncluirPedido", incluirPedido.length === 1, `${incluirPedido.length} chamadas`);
    const corpo = incluirPedido[0]?.param;
    const esperado = {
      cabecalho: {
        codigo_pedido_integracao: `PV-${SUF}`,
        codigo_cliente: Number(cliDepois.omieId),
        data_previsao: "31/08/2026",
        etapa: "50",
        codigo_parcela: "999",
        qtde_parcelas: 2,
      },
      det: [{
        ide: { codigo_item_integracao: "1" },
        produto: { codigo_produto: Number(prodDepois.omieId), quantidade: 1, valor_unitario: 200 },
      }],
      informacoes_adicionais: { codigo_categoria: "1.01.03", codigo_conta_corrente: 11850365, consumidor_final: "S" },
      lista_parcelas: {
        parcela: [
          { numero_parcela: 1, percentual: 50, valor: 100, data_vencimento: "10/09/2026" },
          { numero_parcela: 2, percentual: 50, valor: 100, data_vencimento: "10/10/2026" },
        ],
      },
    };
    check("13b. o corpo recebido bate campo a campo com o contrato do Omie",
      JSON.stringify(corpo) === JSON.stringify(esperado),
      `\n  recebido: ${JSON.stringify(corpo)}\n  esperado: ${JSON.stringify(esperado)}`);

    // 7. reenvio não duplica
    omie.limpar();
    const reenvio = await api("POST", `/omie/pedidos/${ped._id}/enviar`);
    const reenviado = doc(await api("GET", `/pedidos/${ped._id}`));
    check("14. reenviar não manda outro IncluirPedido nem troca o id",
      omie.chamadas("IncluirPedido").length === 0
        && Number(reenviado.omieId) === Number(depois.omieId)
        && reenviado.statusEnvioOmie === "Enviado",
      `chamadas=${omie.chamadas("IncluirPedido").length} omieId=${reenviado.omieId} (era ${depois.omieId}) HTTP ${reenvio.status}`);

    // 8. quando o Omie recusa, o pedido não mente que foi enviado
    const cli2 = doc(await api("POST", "/clientes", {
      codigoIntegracao: `CLI-${SUF}X`, razaoSocial: `Cliente ${SUF} X`, cnpjCpf: `99${SUF}`.slice(0, 14),
      nomeFantasia: "X", email: `x${SUF}@ex.com`, estado: "SP", cep: "01310100",
    }));
    const ped2 = doc(await api("POST", "/pedidos", {
      codigoIntegracao: `PV-${SUF}-ERRO`, clienteId: cli2._id, dataPrevisao: "2026-08-31",
      codigoParcela: "999", qtdeParcelas: 1, categoriaId: folha._id,
      contaCorrenteId: contas.find((c) => c.codigo === 11850365)._id, consumidorFinal: "S",
    }));
    await api("POST", "/pedidoitems", { pedidoId: ped2._id, codigoItemIntegracao: "1", produtoId: prod._id, quantidade: 1, valorUnitario: 200 });
    await api("POST", "/parcelas", { pedidoId: ped2._id, numeroParcela: 1, dataVencimento: "2026-09-10", valor: 200, percentual: 100 });
    for (const etapa of ["10", "20", "30", "40", "50"]) await api("PATCH", `/pedidos/${ped2._id}`, { etapa });

    // credencial quebrada: o Omie devolve 401 e a Central tem de registrar o motivo
    await api("PUT", "/integracoes/providers/omie/configuration/default", { appSecret: "segredo-errado" });
    const falha = await api("POST", `/omie/pedidos/${ped2._id}/enviar`);
    const estado = doc(await api("GET", `/pedidos/${ped2._id}`));
    check("15. recusa do Omie vira status Erro com motivo, nunca Enviado",
      estado.statusEnvioOmie === "Erro" && !estado.omieId && Boolean(estado.omieMensagem),
      `HTTP ${falha.status} status=${estado.statusEnvioOmie} omieId=${estado.omieId} msg=${estado.omieMensagem}`);
    await api("PUT", "/integracoes/providers/omie/configuration/default", { appSecret: omie.credenciais.appSecret });

    // 9. e o pedido que deu erro se recupera quando a credencial volta
    const recuperado = await api("POST", `/omie/pedidos/${ped2._id}/enviar`);
    const estadoFinal = doc(await api("GET", `/pedidos/${ped2._id}`));
    check("16. corrigida a credencial, o mesmo pedido é enviado e limpa a mensagem",
      recuperado.status < 400 && estadoFinal.statusEnvioOmie === "Enviado" && Number(estadoFinal.omieId) > 0 && !estadoFinal.omieMensagem,
      `HTTP ${recuperado.status} status=${estadoFinal.statusEnvioOmie} omieId=${estadoFinal.omieId} msg=${estadoFinal.omieMensagem}`);

    console.log(`\n=== ${passou} provas passaram, ${falhas.length} falharam ===`);
    if (falhas.length) console.log(falhas.map((f) => " - " + f).join("\n"));
    await omie.parar();
    process.exit(falhas.length ? 1 : 0);
  } catch (erro) {
    console.error("erro na prova:", erro);
    await omie.parar();
    process.exit(1);
  }
})();
