"use strict";

const core = require("@oondemand/oon-core-back");
const { montarCliente, montarProduto, montarPedido } = require("./payloads");

const PROVIDER = "omie";

function modelo(nome) {
  const entrada = core.registry.getModel(nome);
  if (!entrada?.mongooseModel) throw new Error(`Model ${nome} não registrada.`);
  return entrada.mongooseModel;
}

/** Executa uma chamada declarada em mappings/omie.js e devolve o corpo da resposta. */
async function chamar(callKey, param, options = {}) {
  const resultado = await core.omie.call({ callKey, payload: { param: [param] }, ...options });
  return resultado?.data ?? resultado?.response ?? resultado;
}

/**
 * Garante que o cliente exista no Omie e devolve o `codigo_cliente_omie`.
 * `codigo_cliente_integracao` é a chave anti-duplicidade: reenviar o mesmo
 * cliente devolve o mesmo id em vez de criar outro.
 */
async function garantirCliente(clienteId, options = {}) {
  const Cliente = modelo("Cliente");
  const cliente = await Cliente.findById(clienteId).lean();
  if (!cliente) throw new Error("Pedido sem cliente: não há o que enviar ao Omie.");
  if (cliente.omieId) return Number(cliente.omieId);

  const resposta = await chamar("incluir-cliente", montarCliente(cliente), options);
  const omieId = Number(resposta?.codigo_cliente_omie || resposta?.codigo_cliente || 0);
  if (!(omieId > 0)) throw new Error("O Omie não devolveu codigo_cliente_omie ao incluir o cliente.");
  await Cliente.updateOne({ _id: cliente._id }, { $set: { omieId } });
  return omieId;
}

/** Mesma ideia para o produto: `codigo_produto_integracao` evita duplicidade. */
async function garantirProduto(produtoId, options = {}) {
  const Produto = modelo("Produto");
  const produto = await Produto.findById(produtoId).lean();
  if (!produto) throw new Error("Item de pedido sem produto: não há o que enviar ao Omie.");
  if (produto.omieId) return Number(produto.omieId);

  const resposta = await chamar("incluir-produto", montarProduto(produto), options);
  const omieId = Number(resposta?.codigo_produto || resposta?.codigo_produto_omie || 0);
  if (!(omieId > 0)) throw new Error("O Omie não devolveu codigo_produto ao incluir o produto.");
  await Produto.updateOne({ _id: produto._id }, { $set: { omieId } });
  return omieId;
}

/**
 * Handler `PEDIDO_ENVIAR_OMIE`: manda o pedido e grava o que voltou.
 *
 * É idempotente por dois caminhos independentes: a fila do Core deduplica pela
 * `idempotencyKey`, e aqui um pedido que já tem `omieId` sai antes de chamar.
 */
async function enviarPedido(event = {}, context = {}) {
  const Pedido = modelo("Pedido");
  const PedidoItem = modelo("PedidoItem");
  const Parcela = modelo("Parcela");

  const pedidoId = event.aggregateId || event.payload?.pedidoId;
  const pedido = await Pedido.findById(pedidoId).lean();
  if (!pedido) throw new Error(`Pedido ${pedidoId} não encontrado.`);
  if (pedido.omieId) {
    await Pedido.updateOne({ _id: pedido._id }, { $set: { statusEnvioOmie: "Enviado" } });
    return { jaEnviado: true, omieId: pedido.omieId };
  }

  const options = { instanceId: event.payload?.instanceId || context.instanceId };
  try {
    const itens = await PedidoItem.find({ pedidoId: pedido._id }).sort({ codigoItemIntegracao: 1 }).lean();
    const parcelas = await Parcela.find({ pedidoId: pedido._id }).sort({ numeroParcela: 1 }).lean();

    // Os ids do Omie são lidos da origem, não dos campos derivados: o recálculo
    // dos lookups é assíncrono e poderia estar atrasado no instante do envio.
    const clienteOmieId = await garantirCliente(pedido.clienteId, options);
    const itensComOmieId = [];
    for (const item of itens) {
      itensComOmieId.push({ ...item, produtoOmieId: await garantirProduto(item.produtoId, options) });
    }

    const corpo = montarPedido({ pedido: { ...pedido, clienteOmieId }, itens: itensComOmieId, parcelas });
    const resposta = await chamar("incluir-pedido", corpo, options);
    const omieId = Number(
      resposta?.codigo_pedido
      ?? resposta?.pedido_venda_produto?.cabecalho?.codigo_pedido
      ?? 0,
    );
    if (!(omieId > 0)) throw new Error("O Omie não devolveu codigo_pedido ao incluir o pedido.");

    await Pedido.updateOne({ _id: pedido._id }, {
      $set: {
        omieId,
        statusEnvioOmie: "Enviado",
        omieEnviadoEm: new Date(),
        omieMensagem: "",
      },
    });
    return { omieId, itens: itensComOmieId.length, parcelas: parcelas.length };
  } catch (erro) {
    // O erro sobe para a fila do Core decidir retentativa; o pedido registra o
    // motivo para quem olha a esteira não precisar abrir log.
    await Pedido.updateOne({ _id: pedido._id }, {
      $set: {
        statusEnvioOmie: "Erro",
        omieMensagem: String(erro?.message || erro).slice(0, 500),
      },
    });
    throw erro;
  }
}

// O ticket que falhou fica parado esperando o backoff exponencial do Core (o
// primeiro intervalo é de um minuto). Quando alguém pede o envio de novo, isso
// é um pedido explícito de "tenta agora" — então o ticket é rearmado.
const REPROCESSAVEIS = ["Erro temporário", "Erro definitivo", "Arquivado"];

/** Coloca o pedido na fila do Core e devolve o ticket, rearmando o que falhou. */
async function enfileirarPedido(pedido) {
  const ticket = await core.enqueueIntegration({
    provider: PROVIDER,
    handler: "PEDIDO_ENVIAR_OMIE",
    resource: "pedidos",
    operation: "incluir-pedido",
    aggregateType: "Pedido",
    aggregateId: String(pedido._id),
    // A chave de idempotência é o código de integração — o mesmo que o Omie usa
    // para recusar duplicidade. Dois cliques no botão viram um envio só.
    idempotencyKey: `pedido:${pedido.codigoIntegracao}`,
    payload: { pedidoId: String(pedido._id) },
  });
  if (REPROCESSAVEIS.includes(ticket?.status)) {
    return core.integrations.reprocessIntegrationTicket(ticket._id);
  }
  return ticket;
}

/** Drena a fila do provedor agora, para o envio não depender de worker externo. */
async function drenarFila(limite = 50) {
  return core.integrations.processIntegrationQueue({ provider: PROVIDER, limit: limite });
}

module.exports = {
  PROVIDER,
  chamar,
  garantirCliente,
  garantirProduto,
  enviarPedido,
  enfileirarPedido,
  drenarFila,
};
