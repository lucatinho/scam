import * as fs from 'fs';
import * as path from 'path';
import ExcelJS from 'exceljs';
import {IRealEstateOffer} from "../interfaces/IRealEstateOffer.interface";

export interface IRealEstateOfferWithStatus extends Omit<IRealEstateOffer, 'price'> {
    price: number | null;
    novidade: 'Sim' | 'Não';
}

const DEFAULT_HISTORY_PATH = path.resolve(process.cwd(), 'historico-anuncios.json');
const DEFAULT_EXCEL_PATH = path.resolve(process.cwd(), 'output-novidades.xlsx');

export function parsePriceToNumber(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value !== 'string') {
        return null;
    }

    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }

    // Extrai o primeiro bloco numérico (ex: "R$ 250.000,00 Locação R$ 1.500,00" -> "250.000,00")
    const match = trimmed.match(/\d[\d.,]*/);
    if (!match) {
        return null;
    }

    let token = match[0].replace(/[.,]+$/, '');
    const hasComma = token.includes(',');
    const hasDot = token.includes('.');

    if (hasComma && hasDot) {
        // Formato brasileiro (250.000,50) vs americano (250,000.50)
        if (token.lastIndexOf(',') > token.lastIndexOf('.')) {
            token = token.replace(/\./g, '').replace(',', '.');
        } else {
            token = token.replace(/,/g, '');
        }
    } else if (hasComma) {
        if (/,\d{1,2}$/.test(token)) {
            token = token.replace(',', '.');
        } else {
            token = token.replace(/,/g, '');
        }
    } else if (hasDot) {
        // Se termina com .XXX (3 dígitos), trata ponto como separador de milhar
        if (/\.\d{3}(\.\d{3})*$/.test(token)) {
            token = token.replace(/\./g, '');
        }
    }

    const parsed = Number(token);
    return Number.isFinite(parsed) ? parsed : null;
}

export function getOfferKey(offer: IRealEstateOffer): string {
    const link = offer.link?.trim();
    if (link) {
        return link;
    }
    return `${offer.type}|${offer.neighborhood}|${offer.info}|${offer.price}`;
}

export function loadKnownOfferKeys(historyPath: string = DEFAULT_HISTORY_PATH): Set<string> {
    if (!fs.existsSync(historyPath)) {
        return new Set<string>();
    }

    try {
        const raw = fs.readFileSync(historyPath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return new Set<string>(parsed.filter((item): item is string => typeof item === 'string'));
        }
        if (parsed && Array.isArray(parsed.knownKeys)) {
            return new Set<string>(parsed.knownKeys.filter((item: unknown): item is string => typeof item === 'string'));
        }
    } catch (err) {
        console.warn('Não foi possível ler o histórico de anúncios, iniciando histórico vazio:', err);
    }

    return new Set<string>();
}

export function saveKnownOfferKeys(keys: Set<string>, historyPath: string = DEFAULT_HISTORY_PATH): void {
    const payload = {
        updatedAt: new Date().toISOString(),
        total: keys.size,
        knownKeys: Array.from(keys),
    };
    fs.writeFileSync(historyPath, JSON.stringify(payload, null, 2), 'utf-8');
}

export function markNovidadesAndUpdateHistory(
    offers: IRealEstateOffer[],
    historyPath: string = DEFAULT_HISTORY_PATH
): { offersWithStatus: IRealEstateOfferWithStatus[]; novidadesCount: number } {
    const knownKeys = loadKnownOfferKeys(historyPath);
    const updatedKeys = new Set<string>(knownKeys);
    let novidadesCount = 0;

    const offersWithStatus: IRealEstateOfferWithStatus[] = offers.map((offer) => {
        const key = getOfferKey(offer);
        const isNew = !knownKeys.has(key);
        if (isNew) {
            novidadesCount += 1;
        }
        updatedKeys.add(key);

        return {
            ...offer,
            price: parsePriceToNumber(offer.price),
            novidade: isNew ? 'Sim' : 'Não',
        };
    });

    // Coloca as novidades no topo para facilitar a visualização mantendo a ordem relativa
    offersWithStatus.sort((a, b) => {
        if (a.novidade === b.novidade) return 0;
        return a.novidade === 'Sim' ? -1 : 1;
    });

    saveKnownOfferKeys(updatedKeys, historyPath);

    return {offersWithStatus, novidadesCount};
}

export async function generateNovidadesExcel(
    offers: IRealEstateOfferWithStatus[],
    excelPath: string = DEFAULT_EXCEL_PATH
): Promise<void> {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Anuncios');

    const rows = offers.map((offer) => [
        offer.novidade,
        offer.type,
        offer.neighborhood,
        offer.info,
        parsePriceToNumber(offer.price),
        offer.link,
        offer.date instanceof Date ? offer.date : new Date(offer.date),
    ]);

    worksheet.addTable({
        name: 'TabelaAnuncios',
        ref: 'A1',
        headerRow: true,
        totalsRow: false,
        style: {
            theme: 'TableStyleMedium9', // Azul, Estilo de tabela média 9
            showRowStripes: true,
        },
        columns: [
            {name: 'Novidade', filterButton: true},
            {name: 'Tipo', filterButton: true},
            {name: 'Bairro', filterButton: true},
            {name: 'Info', filterButton: true},
            {name: 'Valor', filterButton: true},
            {name: 'Link', filterButton: true},
            {name: 'Data', filterButton: true},
        ],
        rows: rows.length > 0 ? rows : [['Não', '', '', '', null, '', '']],
    });

    worksheet.columns = [
        {width: 12}, // Novidade
        {width: 14}, // Tipo
        {width: 26}, // Bairro
        {width: 45}, // Info
        {width: 18}, // Valor
        {width: 60}, // Link
        {width: 20}, // Data
    ];

    const valorCol = worksheet.getColumn(5);
    valorCol.numFmt = 'R$ #,##0.00';

    const dataCol = worksheet.getColumn(7);
    dataCol.numFmt = 'dd/mm/yyyy hh:mm';

    await workbook.xlsx.writeFile(excelPath);
}
