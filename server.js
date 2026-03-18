// ============================================================
// server.js — Bot Gerador de Cartazes — Zé do Feira
// Versão 2.0: Multi-Lojas com Logos Dinâmicas
// Responsável: Jadson
// ============================================================

// ── Dependências principais ──────────────────────────────────
// express   → cria o servidor HTTP que recebe as mensagens do WhatsApp
// axios     → faz as chamadas HTTP para a Evolution API (enviar mensagens/imagens)
// puppeteer → abre um navegador headless para renderizar e capturar o cartaz em PNG
// path      → monta caminhos de arquivos de forma segura em qualquer SO
// fs        → lê o arquivo lojas.json do disco
// dotenv    → carrega as variáveis de ambiente do arquivo .env (API_URL, API_KEY, etc.)
const express = require('express');
const axios = require('axios');
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

// Cria a aplicação Express e habilita o parsing de JSON no corpo das requisições
// (o webhook da Evolution API envia os dados como JSON)
const app = express();
app.use(express.json());

// ============================================================
// PASSO 1 — Carrega o arquivo lojas.json
// Se quiser adicionar nova loja, edite lojas.json e reinicie o bot
// ============================================================
// Lê o arquivo lojas.json sincronamente na inicialização do servidor.
// Ele contém nome, slogan e logo em base64 de cada loja cadastrada.
const lojasData = JSON.parse(fs.readFileSync(path.join(__dirname, 'lojas.json'), 'utf8'));

// ============================================================
// PASSO 2 — Menu de lojas montado automaticamente do lojas.json
// Se quiser adicionar loja nova, só edita o lojas.json
// ============================================================

// Gera dinamicamente a mensagem de menu com a lista de lojas.
// Percorre todas as lojas do JSON e numera cada uma (1, 2, 3...).
// Dessa forma, adicionar uma loja nova ao lojas.json já a inclui no menu sem mexer aqui.
function getMenuLojas() {
  let menu = '🏪 Qual loja vai usar no cartaz?\n\n';
  const lojas = Object.values(lojasData.lojas);
  lojas.forEach((loja, i) => {
    menu += `${i + 1} - ${loja.nome}\n`;
  });
  return menu.trim();
}

// Retorna o objeto da loja escolhida pelo usuário com base no número digitado.
// Subtrai 1 do número porque arrays começam do índice 0.
// Retorna null se o número for inválido (fora do intervalo de lojas cadastradas).
function getLojaByEscolha(numero) {
  const lojas = Object.values(lojasData.lojas);
  const idx = parseInt(numero) - 1;
  if (idx >= 0 && idx < lojas.length) return lojas[idx];
  return null;
}

// ============================================================
// PASSO 3 — Estado das conversas (memória por número)
// ============================================================
// Objeto que guarda o estado de cada conversa ativa.
// A chave é o remoteJid (número do WhatsApp no formato "5511999...@s.whatsapp.net").
// O valor é um objeto com a etapa atual e os dados coletados até o momento
// (produto, preço, unidade, tema, validade, loja).
// Quando o cartaz é gerado, a conversa é apagada para liberar memória.
const conversas = {};

// ============================================================
// PASSO 4 — Serve o index_bot.html como arquivo estático
// ============================================================
// Disponibiliza todos os arquivos da pasta raiz do projeto via HTTP.
// O Puppeteer abre o index_bot.html pelo protocolo file://, mas esse middleware
// também permite acessar a página no navegador durante testes locais.
app.use(express.static(__dirname));

// ============================================================
// PASSO 5 — Webhook: recebe mensagens do WhatsApp
// ============================================================
// Rota POST /webhook — a Evolution API chama esse endpoint toda vez
// que uma mensagem é recebida no WhatsApp conectado.
app.post('/webhook', async (req, res) => {
  // Responde imediatamente com 200 OK para a Evolution API não reenviar o evento.
  // Todo o processamento acontece depois dessa resposta.
  res.sendStatus(200);

  try {
    const body = req.body;

    // Extrai o texto da mensagem — suporta dois formatos:
    // "conversation"         → mensagem de texto simples
    // "extendedTextMessage"  → resposta a uma mensagem anterior (quoted reply)
    const msg = body?.data?.message;
    const texto = msg?.conversation?.trim() || msg?.extendedTextMessage?.text?.trim();

    // Ignora se não houver texto (áudio, figurinha, imagem, etc.)
    if (!texto) return;

    // remoteJid → identificador único do remetente (ex: "5511999887766@s.whatsapp.net")
    const remoteJid = body.data.key.remoteJid;

    // Ignora mensagens enviadas pelo próprio bot para evitar loops infinitos
    if (body.data.key.fromMe) return;

    // -------------------------------------------------------
    // Inicializa o estado da conversa se for a primeira mensagem desse número.
    // Começa sempre na etapa "aguardando_produto".
    // -------------------------------------------------------
    if (!conversas[remoteJid]) {
      conversas[remoteJid] = { etapa: 'aguardando_produto' };
    }

    // Atalho para o objeto de estado da conversa atual
    const estado = conversas[remoteJid];

    // ============================================================
    // FLUXO DE CONVERSA — 4 etapas
    // ============================================================

    // ETAPA 1 — Recebe Produto + Preço
    // O usuário envia tudo numa só mensagem, ex: "Frango 8,99"
    // A última palavra é interpretada como o preço; o restante é o nome do produto.
    if (estado.etapa === 'aguardando_produto') {
      const partes = texto.trim().split(' ');
      const preco = partes[partes.length - 1];                  // última palavra = preço
      const produto = partes.slice(0, partes.length - 1).join(' '); // demais palavras = produto

      // Valida: produto não pode ser vazio e o preço deve ser um número válido
      if (!produto || isNaN(preco.replace(',', '.'))) {
        await enviarMensagem(remoteJid, '⚠️ Envie no formato: *Produto Preço*\nExemplo: Frango 8,99');
        return;
      }

      // Salva os dados e avança para a próxima etapa
      estado.produto = produto.toUpperCase(); // produto em maiúsculas para o cartaz
      estado.preco = preco.replace(',', '.'); // converte vírgula para ponto (padrão numérico)
      estado.etapa = 'aguardando_unidade';

      await enviarMensagem(remoteJid,
        `✅ *${estado.produto}* por R$ ${preco}\n\n` +
        `Qual a unidade?\n\n` +
        `1 - O KG\n2 - A UNIDADE\n3 - O PACOTE\n4 - O LITRO\n5 - A CAIXA\n6 - O FARDO\n7 - O MAÇO\n8 - Sem unidade`
      );
      return;
    }

    // ETAPA 2 — Recebe Unidade
    // O usuário digita um número de 1 a 8 correspondente à unidade de venda.
    // A opção 8 não exibe unidade no cartaz (string vazia '').
    if (estado.etapa === 'aguardando_unidade') {
      const unidades = {
        '1': 'O KG', '2': 'A UNIDADE', '3': 'O PACOTE',
        '4': 'O LITRO', '5': 'A CAIXA', '6': 'O FARDO',
        '7': 'O MAÇO', '8': ''
      };

      // Valida se o número digitado corresponde a uma opção válida
      if (!unidades[texto]) {
        await enviarMensagem(remoteJid, '⚠️ Digite o número da unidade (1 a 8)');
        return;
      }

      // Salva a unidade e avança para a próxima etapa
      estado.unidade = unidades[texto];
      estado.etapa = 'aguardando_tema';

      await enviarMensagem(remoteJid,
        `Qual o setor/tema?\n\n` +
        `1 - 🥩 Açougue\n2 - 🥦 Hortifruti\n3 - ⚡ Oferta Relâmpago\n` +
        `4 - 🐟 Peixaria\n5 - 🍞 Padaria\n6 - 🍺 Bebidas\n` +
        `7 - 💊 Farmácia\n8 - 🌟 Oferta do Dia\n9 - 🎉 Happy Hour\n` +
        `10 - 💰 Preço Baixo\n11 - 🏷️ Promoção\n12 - 🥬 Quarta Hortifruti\n13 - 🔪 Sábado da Carne`
      );
      return;
    }

    // ETAPA 3 — Recebe Tema
    // Cada tema define o texto do cabeçalho (label), a cor de fundo principal (cor)
    // e a cor de destaque (accent) usadas na renderização do cartaz.
    if (estado.etapa === 'aguardando_tema') {
      const temas = {
        '1':  { label: 'AÇOUGUE',             cor: '#cc0000', accent: '#ff4444' },
        '2':  { label: 'HORTIFRUTI FRESCO',   cor: '#1a6b1a', accent: '#2d9e2d' },
        '3':  { label: 'OFERTA RELÂMPAGO',    cor: '#cc0000', accent: '#ff6600' },
        '4':  { label: 'PEIXARIA FRESCA',     cor: '#004080', accent: '#0066cc' },
        '5':  { label: 'PADARIA & CONFEITARIA', cor: '#7a3800', accent: '#b35500' },
        '6':  { label: 'BEBIDAS GELADAS',     cor: '#1a1a4a', accent: '#003399' },
        '7':  { label: 'PROMOÇÃO FARMÁCIA',   cor: '#006644', accent: '#009966' },
        '8':  { label: 'OFERTA DO DIA',       cor: '#b35900', accent: '#e67300' },
        '9':  { label: 'HAPPY HOUR',          cor: '#1a004a', accent: '#660099' },
        '10': { label: 'PREÇO BAIXO',         cor: '#005c8a', accent: '#0088cc' },
        '11': { label: 'PROMOÇÃO',            cor: '#6a0080', accent: '#9900cc' },
        '12': { label: 'QUARTA DO HORTIFRUTI', cor: '#0a5200', accent: '#0d7a00' },
        '13': { label: 'SÁBADO DA CARNE',     cor: '#7a0000', accent: '#aa0000' },
      };

      // Valida se o número digitado corresponde a um tema cadastrado
      if (!temas[texto]) {
        await enviarMensagem(remoteJid, '⚠️ Digite o número do tema (1 a 13)');
        return;
      }

      // Salva o objeto do tema completo (label + cores) e avança para a próxima etapa
      estado.tema = temas[texto];
      estado.etapa = 'aguardando_validade';

      await enviarMensagem(remoteJid,
        `📅 Qual a validade da oferta?\n\n` +
        `• Data simples: *15/03/2026*\n` +
        `• Período: *10/03 até 15/03/2026*\n` +
        `• Sem data: *0* → "enquanto durar o estoque"`
      );
      return;
    }

    // ETAPA 4 — Recebe Validade
    // Trata três formatos diferentes e monta o texto que aparecerá no cartaz:
    //   0          → "ENQUANTO DURAR O ESTOQUE"
    //   "X até Y"  → "De X até Y" (período com intervalo de datas)
    //   data livre → "Válido até: <data>" (data simples informada pelo usuário)
    if (estado.etapa === 'aguardando_validade') {
      if (texto === '0') {
        estado.validade = 'ENQUANTO DURAR O ESTOQUE';
      } else if (texto.toLowerCase().includes('até')) {
        // Período: "10/03 até 15/03/2026"
        estado.validade = `De ${texto}`;
      } else {
        // Data simples
        estado.validade = `Válido até: ${texto}`;
      }
      // Avança para a última etapa: escolha da loja
      estado.etapa = 'aguardando_loja';

      // Envia o menu de lojas gerado dinamicamente a partir do lojas.json
      await enviarMensagem(remoteJid, getMenuLojas());
      return;
    }

    // ETAPA 5 — Recebe Loja e GERA O CARTAZ
    // Última etapa: o usuário escolhe a loja, o bot gera o cartaz e encerra a conversa.
    if (estado.etapa === 'aguardando_loja') {
      const loja = getLojaByEscolha(texto);

      // Se o número digitado não corresponder a nenhuma loja, solicita nova entrada
      if (!loja) {
        const total = Object.keys(lojasData.lojas).length;
        await enviarMensagem(remoteJid, `⚠️ Digite um número de 1 a ${total}`);
        return;
      }

      // Marca a etapa como "gerando" para evitar que novas mensagens durante
      // o processamento reiniciem o fluxo antes do cartaz ficar pronto
      estado.etapa = 'gerando';
      await enviarMensagem(remoteJid, `⏳ Gerando cartaz para *${loja.nome}*, aguarde...`);

      // -------------------------------------------------------
      // Gera o cartaz com Puppeteer, passando a logo da loja.
      // Retorna o cartaz pronto como string base64 (PNG).
      // -------------------------------------------------------
      const pngBase64 = await gerarCartaz(estado, loja);

      // Envia a imagem gerada diretamente para o WhatsApp do usuário
      await enviarImagem(remoteJid, pngBase64);

      // Apaga a conversa da memória para liberar espaço e permitir um novo cartaz
      delete conversas[remoteJid];

      // Confirma o sucesso e exibe o slogan da loja escolhida
      await enviarMensagem(remoteJid, `✅ Cartaz gerado com sucesso!\n\n_${loja.slogan}_ 🛒`);
      return;
    }

  } catch (err) {
    // Registra erros no console sem travar o servidor
    console.error('❌ Erro no webhook:', err.message);
  }
});

// ============================================================
// PASSO 6 — Função que abre o Puppeteer e gera o PNG
// Recebe os dados do cartaz + os dados da loja (logo + slogan)
// ============================================================
// Abre um navegador headless (sem interface gráfica), carrega o index_bot.html,
// injeta todos os dados do cartaz via JavaScript e captura o canvas como PNG base64.
async function gerarCartaz(dados, loja) {
  // Inicia o Chromium em modo headless (sem abrir janela).
  // --no-sandbox e --disable-setuid-sandbox são necessários para rodar em servidores Linux.
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();

  // Define o tamanho do viewport igual ao tamanho do canvas do cartaz (800x1150 px)
  await page.setViewport({ width: 800, height: 1150 });

  // Abre o arquivo HTML local pelo protocolo file://
  // waitUntil: 'networkidle0' garante que todas as fontes e recursos foram carregados
  const htmlPath = `file://${path.join(__dirname, 'index_bot.html')}`;
  await page.goto(htmlPath, { waitUntil: 'networkidle0' });

  // -------------------------------------------------------
  // Injeta os dados do cartaz E a logo da loja na página.
  // page.evaluate() executa código dentro do contexto do navegador.
  // Os argumentos "dados" e "loja" são serializados e passados como "d" e "l".
  // -------------------------------------------------------
  await page.evaluate((d, l) => {
    // Define a variável global que o index_bot.html usa para montar o cartaz
    window.cartazDados = {
      produto:    d.produto,
      preco:      d.preco,
      unidade:    d.unidade,
      temaLabel:  d.tema.label,
      temaCor:    d.tema.cor,
      temaAccent: d.tema.accent,
      validade:   d.validade,
      logoBase64: l.logo_base64,   // ← Logo específica da loja (base64)
      slogan:     l.slogan         // ← Slogan específico da loja
    };
    gerarCartaz(); // Função definida dentro do index_bot.html que desenha o canvas
  }, dados, loja);

  // Aguarda 500ms para o canvas terminar de renderizar todas as fontes e imagens
  await page.waitForTimeout(500);

  // Captura o conteúdo do elemento <canvas id="cartaz"> como imagem PNG em base64.
  // split(',')[1] remove o prefixo "data:image/png;base64," retornando só os bytes.
  const pngBase64 = await page.evaluate(() => {
    const canvas = document.getElementById('cartaz');
    return canvas.toDataURL('image/png').split(',')[1];
  });

  // Fecha o navegador para liberar memória e recursos do sistema
  await browser.close();
  return pngBase64;
}

// ============================================================
// PASSO 7 — Funções auxiliares de envio via Evolution API
// ============================================================
// Lê as credenciais da Evolution API a partir das variáveis de ambiente (.env)
const API_URL      = process.env.EVOLUTION_API_URL;      // URL base da API (ex: https://sua-api.com)
const API_KEY      = process.env.EVOLUTION_API_KEY;      // Chave de autenticação da API
const API_INSTANCE = process.env.EVOLUTION_INSTANCE;     // Nome da instância WhatsApp conectada

// Envia uma mensagem de texto simples para o número informado via Evolution API
async function enviarMensagem(remoteJid, texto) {
  await axios.post(`${API_URL}/message/sendText/${API_INSTANCE}`, {
    number: remoteJid,
    text: texto
  }, {
    headers: { apikey: API_KEY }
  });
}

// Envia uma imagem PNG (em base64) para o número informado via Evolution API.
// O campo "caption" define a legenda que aparece abaixo da imagem no WhatsApp.
async function enviarImagem(remoteJid, base64) {
  await axios.post(`${API_URL}/message/sendMedia/${API_INSTANCE}`, {
    number: remoteJid,
    mediatype: 'image',
    mimetype: 'image/png',
    media: base64,
    encoding: true,
    caption: '🛒 Seu cartaz está pronto para imprimir!'
  }, {
    headers: { apikey: API_KEY }
  });
}

// ============================================================
// INICIA O SERVIDOR
// ============================================================
// Usa a porta definida em PORT no .env ou a porta 3000 como padrão.
// Após iniciar, exibe no console quantas lojas estão cadastradas no lojas.json.
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`✅ Bot Zé do Feira rodando na porta ${PORT}`);
  console.log(`📋 Lojas cadastradas: ${Object.keys(lojasData.lojas).length}`);
});
