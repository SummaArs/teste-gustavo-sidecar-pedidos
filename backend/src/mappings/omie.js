"use strict";

const { defineOmieMapping } = require("@oondemand/oon-core-back");
const {
  mapearCategoria,
  mapearContaCorrente,
  mapearCondicaoPagamento,
} = require("../services/omie/referencias");
const { enviarPedido } = require("../services/omie/envio");

/**
 * Conexões com o Omie.
 *
 * A Central declara o QUE chamar; o Core faz o COMO — cliente HTTP, credenciais
 * por instância, fila com idempotência, retentativa exponencial, webhook e o
 * estado de cada lista. Por isso não existe um cliente Omie nesta pasta: o
 * `conformance` da 0.3.75 reprova (`OMIE_CLIENT`), e com razão.
 *
 * As listas de entrada substituem o que a issue original deixava digitado à mão:
 * categoria e conta corrente agora vêm do Omie e o pedido as referencia.
 */

/** Lista de entrada: traz um cadastro do Omie para uma model da Central. */
function listaDeEntrada({ key, label, description, call, model, mapping, order }) {
  return {
    key,
    label,
    description,
    call,
    mode: "full",
    direction: "inbound",
    target: { model, externalKey: "codigo", activeField: "status", inactiveValue: "inativo" },
    mapping,
    policies: { create: true, update: true, inactivate: true, conflict: "remote-wins" },
    batchSize: 100,
    includeInFullSync: true,
    order,
  };
}

defineOmieMapping("teste-gustavo-sidecar-pedidos", {
  instances: [{ id: "default", label: "Omie" }],

  calls: {
    // Chamada mais barata que existe, e serve de teste de conexão.
    "test-connection": {
      label: "Testar conexão com o Omie",
      endpoint: "geral/clientes/",
      call: "ListarClientes",
      param: [{ pagina: 1, registros_por_pagina: 1, apenas_importado_api: "N" }],
      maxAttempts: 1,
      connectionTest: true,
    },

    "list-categories": {
      label: "Listar categorias",
      endpoint: "geral/categorias/",
      call: "ListarCategorias",
      param: [{ pagina: "$input.page", registros_por_pagina: "$input.pageSize" }],
      maxAttempts: 1,
      pagination: { itemsPath: "categoria_cadastro", totalPagesPath: "total_de_paginas", pageSize: 100 },
    },
    "list-current-accounts": {
      label: "Listar contas correntes",
      endpoint: "geral/contacorrente/",
      call: "ListarContasCorrentes",
      param: [{ pagina: "$input.page", registros_por_pagina: "$input.pageSize", apenas_importado_api: "N" }],
      maxAttempts: 1,
      pagination: { itemsPath: "ListarContasCorrentes", totalPagesPath: "total_de_paginas", pageSize: 100 },
    },
    "list-payment-terms": {
      label: "Listar condições de pagamento",
      endpoint: "produtos/formaspagvendas/",
      call: "ListarFormasPagVendas",
      param: [{ pagina: "$input.page", registros_por_pagina: "$input.pageSize" }],
      maxAttempts: 1,
      pagination: { itemsPath: "cadastros", totalPagesPath: "total_de_paginas", pageSize: 100 },
    },

    // Escrita. `param` vem pronto do serviço de envio.
    "incluir-cliente": {
      label: "Incluir cliente",
      endpoint: "geral/clientes/",
      call: "IncluirCliente",
      param: { $path: "$input.param" },
      maxAttempts: 1,
    },
    "alterar-cliente": {
      label: "Alterar cliente",
      endpoint: "geral/clientes/",
      call: "AlterarCliente",
      param: { $path: "$input.param" },
      maxAttempts: 1,
    },
    "incluir-produto": {
      label: "Incluir produto",
      endpoint: "geral/produtos/",
      call: "IncluirProduto",
      param: { $path: "$input.param" },
      maxAttempts: 1,
    },
    "incluir-pedido": {
      label: "Incluir pedido de venda",
      endpoint: "produtos/pedido/",
      call: "IncluirPedido",
      param: { $path: "$input.param" },
      maxAttempts: 1,
    },
    "consultar-pedido": {
      label: "Consultar pedido de venda",
      endpoint: "produtos/pedido/",
      call: "ConsultarPedido",
      param: { $path: "$input.param" },
      maxAttempts: 1,
    },
    "trocar-etapa-pedido": {
      label: "Trocar etapa do pedido",
      endpoint: "produtos/pedido/",
      call: "TrocarEtapaPedido",
      param: { $path: "$input.param" },
      maxAttempts: 1,
    },
    // A descrição de cada coluna da esteira é configurável por empresa no Omie;
    // esta chamada é o que permitirá sincronizar os rótulos no futuro.
    "list-billing-stages": {
      label: "Listar etapas de faturamento",
      endpoint: "produtos/etapafat/",
      call: "ListarEtapasFaturamento",
      param: [{ pagina: "$input.page", registros_por_pagina: "$input.pageSize" }],
      maxAttempts: 1,
      pagination: { itemsPath: "cadastros", totalPagesPath: "total_de_paginas", pageSize: 100 },
    },
  },

  lists: [
    listaDeEntrada({
      key: "categorias",
      label: "Categorias",
      description: "Categorias financeiras do Omie usadas em informacoes_adicionais.codigo_categoria.",
      call: "list-categories",
      model: "Categoria",
      mapping: mapearCategoria,
      order: 10,
    }),
    listaDeEntrada({
      key: "contas-correntes",
      label: "Contas correntes",
      description: "Contas correntes do Omie usadas em informacoes_adicionais.codigo_conta_corrente.",
      call: "list-current-accounts",
      model: "ContaCorrente",
      mapping: mapearContaCorrente,
      order: 20,
    }),
    listaDeEntrada({
      key: "condicoes-pagamento",
      label: "Condições de pagamento",
      description: "Formas de pagamento aceitas em cabecalho.codigo_parcela.",
      call: "list-payment-terms",
      model: "CondicaoPagamento",
      mapping: mapearCondicaoPagamento,
      order: 30,
    }),
  ],

  handlers: {
    PEDIDO_ENVIAR_OMIE: enviarPedido,
  },
});

module.exports = { listaDeEntrada };
