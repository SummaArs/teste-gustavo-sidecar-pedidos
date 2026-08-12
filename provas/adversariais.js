/**
 * provas.js — arnês adversarial da Central teste-gustavo-sidecar-pedidos.
 *
 * Cada prova enuncia o que PRECISA DAR ERRADO e falha se der certo.
 * Roda contra o backend vivo (npm run dev:backend) — nada é simulado.
 */
const BASE = process.env.BASE || "http://localhost:4000";
const TOKEN = process.env.DEV_TOKEN || "dev-local";
const SUF = process.env.SUF || `P${Date.now().toString(36)}`;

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
const recusou = (r) => r.status >= 400;

/**
 * Categoria e conta corrente normalmente chegam sincronizadas do Omie. Aqui elas
 * são criadas uma vez para o pedido ter o que referenciar sem depender da API.
 */
let referencias = null;
async function garantirReferencias() {
  if (referencias) return referencias;
  // busca pelo código exato: a base pode já ter outras referências sincronizadas
  const buscar = async (rota, codigo) => (await api("GET", `${rota}?codigo=${encodeURIComponent(codigo)}`)).body?.results?.[0];
  const categoria = (await buscar("/categorias", "1.01.03")) ?? doc(await api("POST", "/categorias", {
    codigo: "1.01.03", descricao: "Venda de Mercadorias", natureza: "Receita", selecionavel: true,
  }));
  const contaCorrente = (await buscar("/contacorrentes", 11850365)) ?? doc(await api("POST", "/contacorrentes", {
    codigo: 11850365, descricao: "Banco do Brasil - CC 1234-5", tipo: "CX",
  }));
  referencias = { categoriaId: categoria._id, contaCorrenteId: contaCorrente._id };
  return referencias;
}

async function criarPedidoCompleto({ semNfe = false, parcelas = "ok", codigoParcela = "999", id }) {
  const cli = doc(await api("POST", "/clientes", semNfe
    ? { codigoIntegracao: `CLI-${id}`, razaoSocial: `Cliente ${id}` }
    : {
        codigoIntegracao: `CLI-${id}`, razaoSocial: `Cliente ${id}`, cnpjCpf: `1234567800${id}`.slice(-14),
        nomeFantasia: `Fantasia ${id}`, email: `c${id}@ex.com`, estado: "SP", cep: "01310100", omieId: 3792227,
      }));
  const prod = doc(await api("POST", "/produtos", {
    codigoIntegracao: `PRD-${id}`, codigo: `SKU-${id}`, descricao: `Produto ${id}`,
    unidade: "UN", ncm: "84713012", valorUnitario: 200, omieId: 4422421,
  }));
  const ped = doc(await api("POST", "/pedidos", {
    codigoIntegracao: `PED-${id}`, clienteId: cli._id, dataPrevisao: "2026-08-31",
    codigoParcela, qtdeParcelas: 2, ...(await garantirReferencias()), consumidorFinal: "S",
  }));
  await api("POST", "/pedidoitems", {
    pedidoId: ped._id, codigoItemIntegracao: "1", produtoId: prod._id, quantidade: 1, valorUnitario: 200,
  });
  if (parcelas === "ok") {
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 1, dataVencimento: "2026-09-10", valor: 100, percentual: 50 });
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 2, dataVencimento: "2026-10-10", valor: 100, percentual: 50 });
  } else if (parcelas === "falta") {
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 1, dataVencimento: "2026-09-10", valor: 100, percentual: 50 });
  } else if (parcelas === "percentual") {
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 1, dataVencimento: "2026-09-10", valor: 100, percentual: 40 });
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 2, dataVencimento: "2026-10-10", valor: 100, percentual: 40 });
  } else if (parcelas === "valor") {
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 1, dataVencimento: "2026-09-10", valor: 50, percentual: 50 });
    await api("POST", "/parcelas", { pedidoId: ped._id, numeroParcela: 2, dataVencimento: "2026-10-10", valor: 50, percentual: 50 });
  }
  return { cli, prod, ped };
}

async function subirAte(pedidoId, etapaAlvo) {
  const ordem = ["00", "10", "20", "30", "40", "50"];
  let ultimo = null;
  for (const etapa of ordem.slice(1, ordem.indexOf(etapaAlvo) + 1)) {
    ultimo = await api("PATCH", `/pedidos/${pedidoId}`, { etapa });
    if (ultimo.status >= 400) break;
  }
  return ultimo;
}

(async () => {
  console.log(`=== Provas adversariais (sufixo ${SUF}) ===\n`);

  // 1. criar pedido já em 40 ou 50 → recusado (initialStages = ["00","10"])
  {
    const { cli } = await criarPedidoCompleto({ id: `${SUF}A` });
    for (const etapa of ["40", "50"]) {
      const r = await api("POST", "/pedidos", {
        codigoIntegracao: `PED-${SUF}A-${etapa}`, clienteId: cli._id, dataPrevisao: "2026-08-31",
        etapa, codigoParcela: "999", qtdeParcelas: 1, ...(await garantirReferencias()), consumidorFinal: "S",
      });
      check(`1. criar pedido direto na etapa ${etapa} é recusado`, recusou(r), `HTTP ${r.status} ${JSON.stringify(r.body)}`);
    }
    const ok = await api("POST", "/pedidos", {
      codigoIntegracao: `PED-${SUF}A-00`, clienteId: cli._id, dataPrevisao: "2026-08-31",
      etapa: "00", codigoParcela: "999", qtdeParcelas: 1, ...(await garantirReferencias()), consumidorFinal: "S",
    });
    check("1b. controle: criar em 00 é aceito (a guarda não bloqueia tudo)", ok.status === 201, `HTTP ${ok.status} ${JSON.stringify(ok.body)}`);
  }

  // 2. 00 → 10 sem item → 422
  {
    const { cli } = await criarPedidoCompleto({ id: `${SUF}B` });
    const vazio = doc(await api("POST", "/pedidos", {
      codigoIntegracao: `PED-${SUF}B-vazio`, clienteId: cli._id, dataPrevisao: "2026-08-31",
      codigoParcela: "999", qtdeParcelas: 1, ...(await garantirReferencias()), consumidorFinal: "S",
    }));
    const r = await api("PATCH", `/pedidos/${vazio._id}`, { etapa: "10" });
    check("2. 00 → 10 sem item é recusado", recusou(r), `HTTP ${r.status} ${JSON.stringify(r.body)}`);
  }

  // 3. 40 → 50 com cliente sem CNPJ/e-mail/UF/CEP → recusado
  {
    const { ped } = await criarPedidoCompleto({ id: `${SUF}C`, semNfe: true });
    const r = await subirAte(ped._id, "50");
    const atual = doc(await api("GET", `/pedidos/${ped._id}`));
    check("3. 40 → 50 com cliente sem dados de NF-e é recusado", recusou(r) && atual.etapa !== "50", `HTTP ${r.status} etapa=${atual.etapa} ${JSON.stringify(r.body)}`);
  }

  // 4. 40 → 50 com parcelas que não fecham → recusado (3 variações)
  for (const [caso, modo] of [["parcela faltando", "falta"], ["percentual != 100", "percentual"], ["soma != total", "valor"]]) {
    const { ped } = await criarPedidoCompleto({ id: `${SUF}D${modo}`, parcelas: modo });
    const r = await subirAte(ped._id, "50");
    const atual = doc(await api("GET", `/pedidos/${ped._id}`));
    check(`4. 40 → 50 com ${caso} é recusado`, recusou(r) && atual.etapa !== "50", `HTTP ${r.status} etapa=${atual.etapa} ${JSON.stringify(r.body)}`);
  }

  // 5. 10 → 50 (pulo de etapa) → recusado
  {
    const { ped } = await criarPedidoCompleto({ id: `${SUF}E` });
    await api("PATCH", `/pedidos/${ped._id}`, { etapa: "10" });
    const r = await api("PATCH", `/pedidos/${ped._id}`, { etapa: "50" });
    const atual = doc(await api("GET", `/pedidos/${ped._id}`));
    check("5. pulo de etapa 10 → 50 é recusado", recusou(r) && atual.etapa === "10", `HTTP ${r.status} etapa=${atual.etapa} ${JSON.stringify(r.body)}`);
  }

  // 6. caminho feliz até 50 + campos travados + onEnter
  let pedidoFaturavel = null;
  {
    const { ped, cli, prod } = await criarPedidoCompleto({ id: `${SUF}F` });
    const r = await subirAte(ped._id, "50");
    const atual = doc(await api("GET", `/pedidos/${ped._id}`));
    check("6a. pedido completo chega na etapa 50", r.status < 400 && atual.etapa === "50", `HTTP ${r.status} etapa=${atual.etapa} ${JSON.stringify(r.body)}`);
    check("6b. onEnter marca statusEnvioOmie = Pendente", atual.statusEnvioOmie === "Pendente", `statusEnvioOmie=${atual.statusEnvioOmie}`);
    const criouOutro = await api("POST", "/clientes", { codigoIntegracao: `CLI-${SUF}F2`, razaoSocial: "Outro" });
    const outroCli = doc(criouOutro);
    check("6c0. pré-requisito: dá para cadastrar um segundo cliente com o mínimo (sem CNPJ)",
      criouOutro.status === 201 && outroCli._id, `HTTP ${criouOutro.status} ${JSON.stringify(criouOutro.body)}`);
    const tamper = await api("PATCH", `/pedidos/${ped._id}`, { clienteId: outroCli._id });
    const depois = doc(await api("GET", `/pedidos/${ped._id}`));
    check("6c. PATCH em clienteId na etapa 50 é recusado (lockedFieldsByStage)",
      recusou(tamper) && String(depois.clienteId) === String(atual.clienteId), `HTTP ${tamper.status} ${JSON.stringify(tamper.body)}`);
    pedidoFaturavel = { ped: depois, cli, prod };
  }

  // 7. PUT em PedidoItem.valorTotal divergente → recusado ou ignorado (campo computed)
  {
    const { ped, prod } = await criarPedidoCompleto({ id: `${SUF}G` });
    const itens = await api("GET", `/pedidoitems?pedidoId=${ped._id}`);
    const lista = itens.body?.data ?? itens.body?.pedidoItens ?? itens.body?.results ?? [];
    const item = Array.isArray(lista) ? lista[0] : null;
    const alvo = item || doc(await api("POST", "/pedidoitems", {
      pedidoId: ped._id, codigoItemIntegracao: "9", produtoId: prod._id, quantidade: 1, valorUnitario: 200,
    }));
    const r = await api("PUT", `/pedidoitems/${alvo._id}`, {
      pedidoId: ped._id, codigoItemIntegracao: alvo.codigoItemIntegracao, produtoId: alvo.produtoId,
      quantidade: 1, valorUnitario: 200, valorTotal: 999999,
    });
    const depois = doc(await api("GET", `/pedidoitems/${alvo._id}`));
    check("7. valorTotal adulterado no PedidoItem não passa (recusado ou recalculado)",
      recusou(r) || Number(depois.valorTotal) === 200, `HTTP ${r.status} valorTotal=${depois.valorTotal}`);
  }

  // 8. deleteProtection
  {
    const { cli, prod, ped } = await criarPedidoCompleto({ id: `${SUF}H` });
    const rc = await api("DELETE", `/clientes/${cli._id}`);
    check("8a. excluir cliente com pedido é recusado", recusou(rc), `HTTP ${rc.status} ${JSON.stringify(rc.body)}`);
    const rp = await api("DELETE", `/produtos/${prod._id}`);
    check("8b. excluir produto usado em item é recusado", recusou(rp), `HTTP ${rp.status} ${JSON.stringify(rp.body)}`);
    const rd = await api("DELETE", `/pedidos/${ped._id}`);
    check("8c. excluir pedido com itens é recusado", recusou(rd), `HTTP ${rd.status} ${JSON.stringify(rd.body)}`);
  }

  // 9. duas inclusões concorrentes de parcela que juntas passam do total → uma só passa
  {
    const { ped } = await criarPedidoCompleto({ id: `${SUF}I`, parcelas: "nenhuma" });
    const p = { pedidoId: ped._id, dataVencimento: "2026-09-10", valor: 150, percentual: 75 };
    const [a, b] = await Promise.all([
      api("POST", "/parcelas", { ...p, numeroParcela: 1 }),
      api("POST", "/parcelas", { ...p, numeroParcela: 2 }),
    ]);
    const aceitos = [a, b].filter((r) => r.status === 201).length;
    const pedido = doc(await api("GET", `/pedidos/${ped._id}`));
    // 9b. contenção: mesmo que a invariável deixe passar, a guarda 40 → 50 não deixa faturar
    const ate50 = await subirAte(ped._id, "50");
    const depois = doc(await api("GET", `/pedidos/${ped._id}`));
    check("9b. contenção: pedido com parcelas estouradas não chega na etapa 50",
      recusou(ate50) && depois.etapa !== "50",
      `HTTP ${ate50.status} etapa=${depois.etapa} soma=${depois.parcelasValorTotal}`);
    check("9. concorrência: 150 + 150 num pedido de 200 — só uma parcela entra",
      aceitos === 1 && Number(pedido.parcelasValorTotal) <= 200,
      `aceitos=${aceitos} soma=${pedido.parcelasValorTotal} status=[${a.status},${b.status}] ${JSON.stringify(b.body ?? a.body)}`);
  }

  // 10. prova de suficiência: montar o corpo do IncluirPedido a partir do que a Central guarda
  {
    const { ped } = pedidoFaturavel;
    const pedido = doc(await api("GET", `/pedidos/${ped._id}`));
    const itensRes = await api("GET", `/pedidoitems?pedidoId=${pedido._id}&pageSize=200`);
    const parcRes = await api("GET", `/parcelas?pedidoId=${pedido._id}&pageSize=200`);
    const arr = (r, ...chaves) => {
      const b = r.body || {};
      for (const k of ["data", "results", "items", ...chaves]) if (Array.isArray(b[k])) return b[k];
      return Array.isArray(b) ? b : [];
    };
    const itens = arr(itensRes, "pedidoItens").filter((i) => String(i.pedidoId) === String(pedido._id));
    const parcelas = arr(parcRes, "parcelas").filter((i) => String(i.pedidoId) === String(pedido._id))
      .sort((x, y) => x.numeroParcela - y.numeroParcela);
    const br = (iso) => { const d = new Date(iso); return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`; };
    const payload = {
      cabecalho: {
        codigo_pedido_integracao: pedido.codigoIntegracao,
        codigo_cliente: pedido.clienteOmieId,
        data_previsao: br(pedido.dataPrevisao),
        etapa: pedido.etapa,
        codigo_parcela: pedido.codigoParcela,
        qtde_parcelas: pedido.qtdeParcelas,
      },
      det: itens.map((i) => ({
        ide: { codigo_item_integracao: i.codigoItemIntegracao },
        produto: { codigo_produto: i.produtoOmieId, quantidade: i.quantidade, valor_unitario: i.valorUnitario },
      })),
      informacoes_adicionais: {
        codigo_categoria: pedido.codigoCategoria,
        codigo_conta_corrente: pedido.codigoContaCorrente,
        consumidor_final: pedido.consumidorFinal,
      },
      lista_parcelas: {
        parcela: parcelas.map((p) => ({
          numero_parcela: p.numeroParcela, percentual: p.percentual, valor: p.valor, data_vencimento: br(p.dataVencimento),
        })),
      },
    };
    const esperado = {
      cabecalho: {
        codigo_pedido_integracao: pedido.codigoIntegracao, codigo_cliente: 3792227, data_previsao: "31/08/2026",
        etapa: "50", codigo_parcela: "999", qtde_parcelas: 2,
      },
      det: [{ ide: { codigo_item_integracao: "1" }, produto: { codigo_produto: 4422421, quantidade: 1, valor_unitario: 200 } }],
      informacoes_adicionais: { codigo_categoria: "1.01.03", codigo_conta_corrente: 11850365, consumidor_final: "S" },
      lista_parcelas: { parcela: [
        { numero_parcela: 1, percentual: 50, valor: 100, data_vencimento: "10/09/2026" },
        { numero_parcela: 2, percentual: 50, valor: 100, data_vencimento: "10/10/2026" },
      ] },
    };
    const igual = JSON.stringify(payload) === JSON.stringify(esperado);
    check("10. payload IncluirPedido bate campo a campo com o esperado da issue", igual,
      `\n  gerado:   ${JSON.stringify(payload)}\n  esperado: ${JSON.stringify(esperado)}`);
    if (igual) console.log("\n--- payload gerado ---\n" + JSON.stringify(payload, null, 2));
  }

  console.log(`\n=== ${passou} provas passaram, ${falhas.length} falharam ===`);
  if (falhas.length) { console.log(falhas.map((f) => " - " + f).join("\n")); process.exit(1); }
})();
