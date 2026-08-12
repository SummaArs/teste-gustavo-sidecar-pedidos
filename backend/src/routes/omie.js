"use strict";

const { defineRoutes, registry, GenericError } = require("@oondemand/oon-core-back");
const { enfileirarPedido, drenarFila } = require("../services/omie/envio");

/**
 * Ações de negócio sobre a integração.
 *
 * A configuração do Omie (credenciais, teste de conexão, sincronismo das listas)
 * já tem rota nativa em /integracoes e é coisa de administrador. O que está aqui
 * é o outro lado: mandar um pedido, que é ato de quem opera a esteira. Por isso
 * a permissão cobrada é `pedidos.write`, não `integracoes.operar`.
 */

const ETAPA_FATURAR = "50";

function pedidoModel() {
  const entrada = registry.getModel("Pedido");
  if (!entrada?.mongooseModel) throw new GenericError("Model Pedido não registrada.", { statusCode: 500 });
  return entrada.mongooseModel;
}

/** Só sai da Central o pedido que a esteira já aprovou. */
function assertEnviavel(pedido) {
  if (!pedido) throw new GenericError("Pedido não encontrado.", { statusCode: 404 });
  if (pedido.etapa !== ETAPA_FATURAR) {
    throw new GenericError(
      "O pedido só vai ao Omie na etapa 50 (Faturar); a esteira é quem libera.",
      { statusCode: 422, code: "PEDIDO_FORA_DA_ETAPA_DE_FATURAMENTO" },
    );
  }
  if (pedido.situacao !== "Aberto") {
    throw new GenericError("Pedido cancelado ou já faturado não é reenviado.", {
      statusCode: 422,
      code: "PEDIDO_NAO_ESTA_ABERTO",
    });
  }
  return pedido;
}

async function enviar(pedido) {
  const ticket = await enfileirarPedido(pedido);
  const drenagem = await drenarFila();
  const atual = await pedidoModel().findById(pedido._id).lean();
  return {
    pedido: pedido.codigoIntegracao,
    ticket: String(ticket?._id || ""),
    processados: drenagem?.results?.length ?? 0,
    statusEnvioOmie: atual?.statusEnvioOmie,
    omieId: atual?.omieId ?? null,
    mensagem: atual?.omieMensagem || "",
  };
}

defineRoutes("/omie", (router) => {
  // Envia um pedido específico.
  router.private.post(
    "/pedidos/:id/enviar",
    { permission: "pedidos.write", audit: { entidade: "Pedido", acao: "alterado" } },
    async (req, res) => {
      const pedido = assertEnviavel(await pedidoModel().findById(req.params.id).lean());
      res.json({ message: "OK", resultado: await enviar(pedido) });
    },
  );

  // Varre o que a esteira já marcou como Pendente e ficou para trás.
  router.private.post(
    "/pedidos/enviar-pendentes",
    { permission: "pedidos.write" },
    async (_req, res) => {
      const pendentes = await pedidoModel()
        .find({ etapa: ETAPA_FATURAR, situacao: "Aberto", statusEnvioOmie: { $in: ["Pendente", "Erro"] }, omieId: { $in: [null, undefined] } })
        .limit(100)
        .lean();
      const resultados = [];
      for (const pedido of pendentes) resultados.push(await enviar(pedido));
      res.json({ message: "OK", pendentes: pendentes.length, resultados });
    },
  );
});
