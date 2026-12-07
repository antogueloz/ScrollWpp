import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { config } from '../src/config.js';

interface Row {
  codigo: string;
  descripcion: string;
  familia: string;
  stock: number | null;
  pVenta: number;
  pDist: number;
  marca: string;
  modelo: string;
  calidad: string;
}

const ROWS: Row[] = [
  { codigo: 'PAN-SAM-A15', descripcion: 'Pantalla Samsung A15', familia: 'Pantallas', stock: 24, pVenta: 60.0, pDist: 40.42, marca: 'Samsung', modelo: 'A15', calidad: 'Incell C/M' },
  { codigo: 'PAN-SAM-A35', descripcion: 'Pantalla Samsung A35', familia: 'Pantallas', stock: 15, pVenta: 85.0, pDist: 58.0, marca: 'Samsung', modelo: 'A35', calidad: 'AMOLED' },
  { codigo: 'PAN-IP-11', descripcion: 'Pantalla iPhone 11', familia: 'Pantallas', stock: 8, pVenta: 145.0, pDist: 98.0, marca: 'Apple', modelo: 'iPhone 11', calidad: 'Incell HD' },
  { codigo: 'PAN-IP-13', descripcion: 'Pantalla iPhone 13', familia: 'Pantallas', stock: 5, pVenta: 210.0, pDist: 142.0, marca: 'Apple', modelo: 'iPhone 13', calidad: 'OLED Hard' },
  { codigo: 'PAN-XIA-R15', descripcion: 'Pantalla Xiaomi Redmi 15', familia: 'Pantallas', stock: 0, pVenta: 72.0, pDist: 48.5, marca: 'Xiaomi', modelo: 'Redmi 15', calidad: 'Incell' },
  { codigo: 'BAT-SAM-A15', descripcion: 'Batería Samsung A15', familia: 'Baterías', stock: 30, pVenta: 45.0, pDist: 30.0, marca: 'Samsung', modelo: 'A15', calidad: 'Original' },
  { codigo: 'BAT-IP-12', descripcion: 'Batería iPhone 12', familia: 'Baterías', stock: 12, pVenta: 95.0, pDist: 66.0, marca: 'Apple', modelo: 'iPhone 12', calidad: 'High Copy' },
  { codigo: 'BAT-XIA-9A', descripcion: 'Batería Xiaomi Mi 9A', familia: 'Baterías', stock: 20, pVenta: 38.0, pDist: 25.5, marca: 'Xiaomi', modelo: 'Mi 9A', calidad: 'Original' },
  { codigo: 'CAR-GEN-USB', descripcion: 'Cargador USB-C 20W', familia: 'Cargadores', stock: 100, pVenta: 18.0, pDist: 11.0, marca: 'Genérico', modelo: 'PD 20W', calidad: 'Nuevo' },
  { codigo: 'CAR-IP-20W', descripcion: 'Cargador iPhone 20W', familia: 'Cargadores', stock: 60, pVenta: 25.0, pDist: 16.0, marca: 'Apple', modelo: 'A2305', calidad: 'High Copy' },
  { codigo: 'CAB-GEN-C2C', descripcion: 'Cable USB-C a USB-C 1m', familia: 'Cables', stock: 150, pVenta: 12.0, pDist: 7.0, marca: 'Genérico', modelo: 'C2C 60W', calidad: 'Reforzado' },
  { codigo: 'AUD-TWS-PRO', descripcion: 'Audífonos TWS Pro 6', familia: 'Audífonos', stock: 45, pVenta: 35.0, pDist: 21.0, marca: 'Genérico', modelo: 'TWS Pro 6', calidad: 'Premium' },
  { codigo: 'AUD-TWS-CAL', descripcion: 'Audífonos TWS Call 5', familia: 'Audífonos', stock: 38, pVenta: 28.0, pDist: 17.0, marca: 'Genérico', modelo: 'Call 5', calidad: 'Standard' },
  { codigo: 'CAS-SAM-A15', descripcion: 'Carcasa Samsung A15 Antigolpe', familia: 'Carcasas', stock: 80, pVenta: 15.0, pDist: 8.5, marca: 'Genérico', modelo: 'A15', calidad: 'Antigolpe' },
  { codigo: 'CAS-IP-13', descripcion: 'Carcasa iPhone 13 Transparente', familia: 'Carcasas', stock: 55, pVenta: 12.0, pDist: 6.5, marca: 'Genérico', modelo: 'iPhone 13', calidad: 'TPU' },
  { codigo: 'TEM-SAM-A15', descripcion: 'Tempered Samsung A15', familia: 'Accesorios', stock: 200, pVenta: 8.0, pDist: 4.0, marca: 'Genérico', modelo: 'A15', calidad: '9H' },
  { codigo: 'TRI-GEN-360', descripcion: 'Trípode con aro de luz', familia: 'Accesorios', stock: 18, pVenta: 42.0, pDist: 27.0, marca: 'Genérico', modelo: 'Ring 26cm', calidad: 'Pro' },
  { codigo: 'REP-MIC-USB', descripcion: 'Micrófono de conferencia USB', familia: 'Servicios', stock: null, pVenta: 120.0, pDist: 80.0, marca: 'Genérico', modelo: 'USB Conf', calidad: 'Profesional' },
];

/** Genera el catálogo demo (con columna de precio interno P_DIST que NUNCA debe filtrarse). */
export async function generateSampleCatalog(destPath?: string): Promise<string> {
  const dest = destPath ?? path.join(config.paths.root, 'samples', 'catalogo-demo.xlsx');
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Catálogo');
  ws.columns = [
    { header: 'CÓDIGO', key: 'codigo', width: 16 },
    { header: 'DESCRIPCIÓN', key: 'descripcion', width: 36 },
    { header: 'FAMILIA', key: 'familia', width: 14 },
    { header: 'STOCK', key: 'stock', width: 8 },
    { header: 'P_VENTA', key: 'pVenta', width: 10 },
    { header: 'P_DIST', key: 'pDist', width: 10 },
    { header: 'MARCA', key: 'marca', width: 12 },
    { header: 'MODELO', key: 'modelo', width: 14 },
    { header: 'CALIDAD', key: 'calidad', width: 14 },
  ];
  for (const r of ROWS) ws.addRow(r);
  ws.getRow(1).font = { bold: true };

  await wb.xlsx.writeFile(dest);
  return dest;
}

// Ejecución directa: `npm run generate-catalog`
if (process.argv[1] && process.argv[1].endsWith('generate-sample-catalog.ts')) {
  generateSampleCatalog().then((file) => {
    // eslint-disable-next-line no-console
    console.log(`Catálogo demo generado en: ${file}`);
  });
}
