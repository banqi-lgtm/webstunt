'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { auth, db } from '@/lib/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, getDocs, doc, getDoc, setDoc, deleteDoc, updateDoc } from 'firebase/firestore';
import { 
  Building2, Plus, Search, Edit3, Trash2, Calendar, CheckCircle2, 
  Clock, AlertTriangle, ArrowLeft, Download, RefreshCw, X, Loader2,
  FileSpreadsheet, Filter, Check, ShieldAlert, Sparkles, Layers,
  CalendarCheck, CalendarClock, HelpCircle, MapPin
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { motion, AnimatePresence } from 'framer-motion';
import * as XLSX from 'xlsx';

interface CentroCostoItem {
  id: string;
  nombre: string;
  ciudad?: string;
  estado: string; // 'Programado' | 'En Curso' | 'Realizado' | 'Cancelado'
  fecha: string;  // Periodo de prestación del servicio (texto descriptivo)
  fechaInicio?: string; // YYYY-MM-DD
  fechaFin?: string;    // YYYY-MM-DD
  mes?: string;
  observaciones?: string; // Notas u observaciones del evento
  creadoEl?: string;
  actualizadoEl?: string;
  origen?: string;
}

const ESTADOS_DISPONIBLES = [
  { id: 'Programado', label: 'Programado', color: 'bg-blue-950/70 text-blue-400 border-blue-500/30' },
  { id: 'En Curso', label: 'En Curso', color: 'bg-cyan-950/70 text-cyan-400 border-cyan-500/30' },
  { id: 'Realizado', label: 'Realizado', color: 'bg-emerald-950/70 text-emerald-400 border-emerald-500/30' },
  { id: 'Cancelado', label: 'Cancelado', color: 'bg-rose-950/70 text-rose-400 border-rose-500/30' }
];

const MESES = [
  'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
  'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'
];

const MES_NUM: Record<string, string> = {
  'ENERO': '01', 'ENE': '01', 'JAN': '01', 'JANUARY': '01',
  'FEBRERO': '02', 'FEB': '02', 'FEBRUARY': '02',
  'MARZO': '03', 'MAR': '03', 'MARCH': '03',
  'ABRIL': '04', 'ABR': '04', 'APR': '04', 'APRIL': '04',
  'MAYO': '05', 'MAY': '05',
  'JUNIO': '06', 'JUN': '06', 'JUNE': '06',
  'JULIO': '07', 'JUL': '07', 'JULY': '07',
  'AGOSTO': '08', 'AGO': '08', 'AUG': '08', 'AUGUST': '08',
  'SEPTIEMBRE': '09', 'SEP': '09', 'SEPT': '09', 'SEPTEMBER': '09', 'SET': '09',
  'OCTUBRE': '10', 'OCT': '10', 'OCTOBER': '10',
  'NOVIEMBRE': '11', 'NOV': '11', 'NOVEMBER': '11',
  'DICIEMBRE': '12', 'DIC': '12', 'DEC': '12', 'DECEMBER': '12'
};

/**
 * Obtiene la fecha actual en hora de Colombia (America/Bogota, UTC-5) en formato YYYY-MM-DD
 */
function getTodayColombia(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

/**
 * Normaliza cadenas de texto quitando acentos, espacios extra y convirtiendo a mayúsculas.
 */
function normalizeStr(str: string): string {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

/**
 * Parsea textos como "07 al 13-feb", "1-Feb", "28 al 31 octubre", "22 -September" a fechas ISO (YYYY-MM-DD).
 */
function parseDateRange(rawStr: string, monthContext: string, year = '2026'): { start: string; end: string } {
  if (!rawStr || rawStr === 'Por definir') return { start: '', end: '' };
  const s = String(rawStr).trim().toLowerCase();

  // 1. Si ya es formato ISO YYYY-MM-DD
  const isoMatch = s.match(/(\d{4}-\d{2}-\d{2})(?:\s*(?:al|a|-)\s*(\d{4}-\d{2}-\d{2}))?/);
  if (isoMatch) {
    return {
      start: isoMatch[1],
      end: isoMatch[2] || isoMatch[1]
    };
  }

  // 2. Si es formato latino DD/MM/YYYY o DD-MM-YYYY (ej. 22/02/2026)
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const d = dmyMatch[1].padStart(2, '0');
    const m = dmyMatch[2].padStart(2, '0');
    const y = dmyMatch[3];
    return {
      start: `${y}-${m}-${d}`,
      end: `${y}-${m}-${d}`
    };
  }

  // 3. Extraer año si está especificado en el texto (ej. 2026)
  const yearMatch = s.match(/\b(202\d)\b/);
  const targetYear = yearMatch ? yearMatch[1] : year;

  // 4. Rango de días: "21 al 24", "13 al 15", "11 a 13", "7 y 16", "7 - 8"
  const rangeMatch = s.match(/(\d{1,2})\s*(?:al|-|a|y)\s*(\d{1,2})/);
  const singleMatch = s.match(/(\d{1,2})/);

  let mNum = MES_NUM[monthContext ? monthContext.toUpperCase() : ''] || '';
  const mesKeys = Object.keys(MES_NUM).sort((a, b) => b.length - a.length);
  for (const k of mesKeys) {
    if (s.includes(k.toLowerCase())) {
      mNum = MES_NUM[k];
      break;
    }
  }

  if (!mNum) {
    mNum = '01';
  }

  if (rangeMatch) {
    const d1 = rangeMatch[1].padStart(2, '0');
    const d2 = rangeMatch[2].padStart(2, '0');
    return {
      start: `${targetYear}-${mNum}-${d1}`,
      end: `${targetYear}-${mNum}-${d2}`
    };
  } else if (singleMatch) {
    const d = singleMatch[1].padStart(2, '0');
    return {
      start: `${targetYear}-${mNum}-${d}`,
      end: `${targetYear}-${mNum}-${d}`
    };
  }
  return { start: '', end: '' };
}

/**
 * Función que determina el estado de un evento a partir de sus fechas reales
 * en comparación con la fecha actual de hoy (en hora de Colombia).
 */
function determineEstadoEvento(
  fechaInicio?: string, 
  fechaFin?: string, 
  estadoActual?: string,
  fechaTexto?: string,
  mesTexto?: string
): string {
  if (estadoActual === 'Cancelado') return 'Cancelado';

  let fin = fechaFin || '';
  let inicio = fechaInicio || '';

  // Si faltan fechas pero hay texto descriptivo o contexto de mes, parsear automáticamente
  if ((!inicio || !fin) && fechaTexto && fechaTexto !== 'Por definir') {
    const parsed = parseDateRange(fechaTexto, mesTexto || '');
    if (parsed.start) inicio = inicio || parsed.start;
    if (parsed.end) fin = fin || parsed.end;
  }

  fin = fin || inicio;
  inicio = inicio || fin;

  const hoy = getTodayColombia();

  if (fin && fin < hoy) {
    return 'Realizado';
  }
  if (inicio && inicio <= hoy && fin && fin >= hoy) {
    return 'En Curso';
  }
  if (inicio && inicio > hoy) {
    return 'Programado';
  }

  // Si no tenemos fecha exacta de días pero sí el mes:
  if (mesTexto && MES_NUM[mesTexto.toUpperCase()]) {
    const mesNum = parseInt(MES_NUM[mesTexto.toUpperCase()], 10);
    try {
      const nowCol = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
      const mesActual = nowCol.getMonth() + 1; // 1-12
      if (mesNum < mesActual) {
        return 'Realizado';
      } else if (mesNum > mesActual) {
        return 'Programado';
      }
    } catch {
      // fallback
    }
  }

  return estadoActual || 'Programado';
}

/**
 * Obtiene la fecha representativa en formato ISO (YYYY-MM-DD)
 * para ordenar los eventos de forma consistente del más reciente al más antiguo.
 */
function getSortDate(c: CentroCostoItem): string {
  if (c.fechaFin && /^\d{4}-\d{2}-\d{2}$/.test(c.fechaFin)) return c.fechaFin;
  if (c.fechaInicio && /^\d{4}-\d{2}-\d{2}$/.test(c.fechaInicio)) return c.fechaInicio;
  if (c.fecha && c.fecha !== 'Por definir') {
    const p = parseDateRange(c.fecha, c.mes || '');
    if (p.end) return p.end;
    if (p.start) return p.start;
  }
  if (c.mes && MES_NUM[c.mes.toUpperCase()]) {
    return `2026-${MES_NUM[c.mes.toUpperCase()]}-15`;
  }
  return '1900-01-01';
}

// 50 CCOs oficiales del archivo public/ccos.xlsx con Ciudad, Fechas Reales y Estado
const CANONICAL_CCOS_SEED: Omit<CentroCostoItem, 'creadoEl' | 'actualizadoEl'>[] = [
  // FEBRERO
  { id: 'VALIDA-MOTOCROSS-YAMAHA', nombre: 'VÁLIDA MOTOCROSS YAMAHA', ciudad: 'Girardota', fecha: '1-Feb', fechaInicio: '2026-02-01', fechaFin: '2026-02-01', mes: 'FEBRERO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'SKILL-FEST', nombre: 'SKILL FEST', ciudad: 'Medellín', fecha: '07 al 13-feb', fechaInicio: '2026-02-07', fechaFin: '2026-02-13', mes: 'FEBRERO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: '1RA-VALIDA-COPA-STUNT-COLOMBIA', nombre: '1RA VÁLIDA COPA STUNT COLOMBIA', ciudad: 'Cartagena', fecha: '22-Feb', fechaInicio: '2026-02-22', fechaFin: '2026-02-22', mes: 'FEBRERO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // MARZO
  { id: 'ACTIVACION-MOTOREX', nombre: 'ACTIVACIÓN MOTOREX', ciudad: 'Coello', fecha: '13 al 15-mar', fechaInicio: '2026-03-13', fechaFin: '2026-03-15', mes: 'MARZO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'GLADIADORES-MONDONEDO', nombre: 'GLADIADORES MONDOÑEDO', ciudad: 'Mondoñedo', fecha: '14-Mar', fechaInicio: '2026-03-14', fechaFin: '2026-03-14', mes: 'MARZO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'RALLY-AVENTURA-CHIA', nombre: 'RALLY AVENTURA CHÍA', ciudad: 'Chía', fecha: '21 al 22-mar', fechaInicio: '2026-03-21', fechaFin: '2026-03-22', mes: 'MARZO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'SHOW-PILOTOS-STUNT-MEDELLIN', nombre: 'SHOW PILOTOS STUNT MEDELLÍN', ciudad: 'Medellín', fecha: '25-Mar', fechaInicio: '2026-03-25', fechaFin: '2026-03-25', mes: 'MARZO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // ABRIL
  { id: 'SALES-TRAINING-SUZUKI', nombre: 'SALES TRAINING SUZUKI', ciudad: 'Villavicencio', fecha: '18 al 19-abr', fechaInicio: '2026-04-18', fechaFin: '2026-04-19', mes: 'ABRIL', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'LANZAMIENTO-METELE-NITROX-BOGOTA', nombre: 'LANZAMIENTO MÉTELE NITROX BOGOTÁ', ciudad: 'Bogotá', fecha: '22-Apr', fechaInicio: '2026-04-22', fechaFin: '2026-04-22', mes: 'ABRIL', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'ADVENTURE-CHALLENGE-PALMIRA', nombre: 'ADVENTURE CHALLENGE PALMIRA', ciudad: 'Palmira', fecha: '26-Apr', fechaInicio: '2026-04-26', fechaFin: '2026-04-26', mes: 'ABRIL', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'MRX-GOPRO-MANIZALES', nombre: 'MRX GOPRO MANIZALES', ciudad: 'Manizales', fecha: '26-Apr', fechaInicio: '2026-04-26', fechaFin: '2026-04-26', mes: 'ABRIL', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'BIZ-FEST-MACARENA', nombre: 'BIZ FEST MACARENA', ciudad: 'Medellín', fecha: '29-Apr', fechaInicio: '2026-04-29', fechaFin: '2026-04-29', mes: 'ABRIL', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // MAYO
  { id: 'GP-COLOMBIA-TOCANCIPA-SUZUKI', nombre: 'GP COLOMBIA TOCANCIPÁ (ACOMPAÑAMIENTO SUZUKI)', ciudad: 'Tocancipá', fecha: '16 al 17-may', fechaInicio: '2026-05-16', fechaFin: '2026-05-17', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'MRX-GOPRO-MEDELLIN', nombre: 'MRX GOPRO MEDELLÍN', ciudad: 'Medellín', fecha: '17-May', fechaInicio: '2026-05-17', fechaFin: '2026-05-17', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'FERIA-DE-LAS-2-RUEDAS', nombre: 'FERIA DE LAS 2 RUEDAS', ciudad: 'Medellín', fecha: '21 al 25-may', fechaInicio: '2026-05-21', fechaFin: '2026-05-25', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'ACTIVACION-MRX-GOPRO-F2R-COPA-STUNT', nombre: 'ACTIVACIÓN MRX GOPRO F2R COPA STUNT', ciudad: 'Medellín', fecha: '21 al 24-may', fechaInicio: '2026-05-21', fechaFin: '2026-05-24', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'COPA-STUNT-F2R', nombre: 'COPA STUNT F2R', ciudad: 'Medellín', fecha: '23 al 24-may', fechaInicio: '2026-05-23', fechaFin: '2026-05-24', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'FESTIVAL-STUNT-2026', nombre: 'FESTIVAL STUNT 2026', ciudad: 'Medellín', fecha: '23 al 24-may', fechaInicio: '2026-05-23', fechaFin: '2026-05-24', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'ACTIVACION-COMERCIAL-F2R', nombre: 'ACTIVACIÓN COMERCIAL F2R', ciudad: 'Medellín', fecha: '21 al 24 - may', fechaInicio: '2026-05-21', fechaFin: '2026-05-24', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'ACTIVACION-SOCIOS-F2R', nombre: 'ACTIVACIÓN SOCIOS F2R', ciudad: 'Medellín', fecha: '21 al 24 - may', fechaInicio: '2026-05-21', fechaFin: '2026-05-24', mes: 'MAYO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // JUNIO
  { id: 'MRX-GOPRO-SANTA-MARTA', nombre: 'MRX GOPRO SANTA MARTA', ciudad: 'Santa Marta', fecha: '7-June', fechaInicio: '2026-06-07', fechaFin: '2026-06-07', mes: 'JUNIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'BODEGAZO-MEDELLIN', nombre: 'BODEGAZO MEDELLIN', ciudad: 'Medellin', fecha: '11 al 13 - junio', fechaInicio: '2026-06-11', fechaFin: '2026-06-13', mes: 'JUNIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'ENDURO-WOMEN-MOTORANCH', nombre: 'ENDURO WOMEN MOTORANCH', ciudad: 'Caldas', fecha: '28 - June', fechaInicio: '2026-06-28', fechaFin: '2026-06-28', mes: 'JUNIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'MOTOCROSS-SAN-JERONIMO', nombre: 'MOTOCROSS SAN JERONIMO', ciudad: 'San Jeronimo', fecha: '28 -June', fechaInicio: '2026-06-28', fechaFin: '2026-06-28', mes: 'JUNIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // JULIO
  { id: 'GLADIADORES-GIRARDOT', nombre: 'GLADIADORES GIRARDOT', ciudad: 'Girardot', fecha: '4 al 5 -julio', fechaInicio: '2026-07-04', fechaFin: '2026-07-05', mes: 'JULIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'MRX-GOPRO-CHIA', nombre: 'MRX GOPRO CHIA', ciudad: 'Chia', fecha: '12 - July', fechaInicio: '2026-07-12', fechaFin: '2026-07-12', mes: 'JULIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'SUZUKI-CHALLENGER-PEREIRA', nombre: 'SUZUKI CHALLENGER PEREIRA', ciudad: 'Pereira', fecha: '26 -July', fechaInicio: '2026-07-26', fechaFin: '2026-07-26', mes: 'JULIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'VALIDA-NACIONAL-DE-MOTOCROSS-FEDEMOTO', nombre: 'VALIDA NACIONAL DE MOTOCROSS FEDEMOTO', ciudad: 'Yamaha', fecha: '26-July', fechaInicio: '2026-07-26', fechaFin: '2026-07-26', mes: 'JULIO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // AGOSTO
  { id: 'MRX-GOPRO-CALI', nombre: 'MRX GOPRO CALI', ciudad: 'Cali', fecha: '2 - August', fechaInicio: '2026-08-02', fechaFin: '2026-08-02', mes: 'AGOSTO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'DORADAL-TRANSPORTE-MULA', nombre: 'DORADAL TRANSPORTE MULA', ciudad: 'Doradal', fecha: '13 y 16 agosto', fechaInicio: '2026-08-13', fechaFin: '2026-08-16', mes: 'AGOSTO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'RODAJE-MOBIL-NEIVA', nombre: 'RODAJE MOBIL', ciudad: 'Neiva', fecha: '18 al 20 -agosto', fechaInicio: '2026-08-18', fechaFin: '2026-08-20', mes: 'AGOSTO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'RODAJE-MOBIL-MATEO-MORENO', nombre: 'RODAJE MOBIL - RODAJE MATEO MORENO', ciudad: 'La Guajira', fecha: '23 al 31-agosto', fechaInicio: '2026-08-23', fechaFin: '2026-08-31', mes: 'AGOSTO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'ENCUENTRO-DE-ROYAL-ENFIELD', nombre: 'ENCUENTRO DE ROYAL ENFIELD', ciudad: 'Manizales', fecha: '27 al 30 -agosto', fechaInicio: '2026-08-27', fechaFin: '2026-08-30', mes: 'AGOSTO', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // SEPTIEMBRE
  { id: 'RODAJE-DE-MOBIL-BUCARAMANGA', nombre: 'RODAJE DE MOBIL', ciudad: 'Bucaramanga', fecha: '1 al 3 -septiembre', fechaInicio: '2026-09-01', fechaFin: '2026-09-03', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'RODAJE-AKT-KONTROL', nombre: 'RODAJE AKT KONTROL', ciudad: 'Medellin', fecha: '1 al 3 -septiembre', fechaInicio: '2026-09-01', fechaFin: '2026-09-03', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'RODAJE-DE-MOBIL-CAJAMARCA', nombre: 'RODAJE DE MOBIL', ciudad: 'Cajamarca', fecha: '8 al 10 - septiembre', fechaInicio: '2026-09-08', fechaFin: '2026-09-10', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'SEGUNDA-VALIDA-MOTO-GP-COLOMBIA', nombre: 'SEGUNDA VALIDA DEL MOTO GP COLOMBIA', ciudad: 'Tocancipa', fecha: '11 al 13 - septiembre', fechaInicio: '2026-09-11', fechaFin: '2026-09-13', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'RODAJE-DE-MOBIL-PASTO', nombre: 'RODAJE DE MOBIL', ciudad: 'Pasto', fecha: '14 al 18 - septiembre', fechaInicio: '2026-09-14', fechaFin: '2026-09-18', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'ASADO-DE-MOTOREX', nombre: 'ASADO DE MOTOREX', ciudad: 'Medellin', fecha: '22 -September', fechaInicio: '2026-09-22', fechaFin: '2026-09-22', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'TRACK-DAY-TOCANCIPA', nombre: 'TRACK DAY', ciudad: 'Tocancipa', fecha: '24 al 26 - septiembre', fechaInicio: '2026-09-24', fechaFin: '2026-09-26', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'SUZUKI-CHALLENGE-PUERTO-COLOMBIA', nombre: 'SUZUKI CHALLENGE', ciudad: 'Puerto Colombia', fecha: '25 al 28 - septiembre', fechaInicio: '2026-09-25', fechaFin: '2026-09-28', mes: 'SEPTIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // OCTUBRE
  { id: 'MOTOREX-DUAL-SERIES', nombre: 'MOTOREX DUAL SERIES', ciudad: 'Baranquilla, Santamarta', fecha: '1 al 5 - octubre', fechaInicio: '2026-10-01', fechaFin: '2026-10-05', mes: 'OCTUBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'SUZUKI-CHALLENGE-BUCARAMANGA', nombre: 'SUZUKI CHALLENGE', ciudad: 'Bucaramanga', fecha: '9 al 11 - octubre', fechaInicio: '2026-10-09', fechaFin: '2026-10-11', mes: 'OCTUBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'STUNT-DAY-MEDELLIN', nombre: 'STUNT DAY', ciudad: 'Medellin', fecha: '12 - October', fechaInicio: '2026-10-12', fechaFin: '2026-10-12', mes: 'OCTUBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'GLADIADORES-SANTA-FE', nombre: 'GLADIADORES', ciudad: 'Santa Fe de Antioquia', fecha: '16 al 19 octubre', fechaInicio: '2026-10-16', fechaFin: '2026-10-19', mes: 'OCTUBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'EXPO-2-RUEDAS-OCTUBRE', nombre: 'EXPO 2 RUEDAS', ciudad: 'Bogota', fecha: '28 al 31 octubre', fechaInicio: '2026-10-28', fechaFin: '2026-10-31', mes: 'OCTUBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  
  // NOVIEMBRE
  { id: 'EXPO-2-RUEDAS-NOVIEMBRE', nombre: 'EXPO 2 RUEDAS', ciudad: 'Bogota', fecha: '1 November', fechaInicio: '2026-11-01', fechaFin: '2026-11-01', mes: 'NOVIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'PRIMER-ENCUENTRO-NACIONAL-GIXXER-SUZUKI', nombre: 'PRIMER ENCUENTRO NACIONAL DE GIXXER SUZUKI', ciudad: 'Tocancipa', fecha: '7 - 8 - noviembre', fechaInicio: '2026-11-07', fechaFin: '2026-11-08', mes: 'NOVIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'RALLY-KTM-MOTOREX', nombre: 'RALLY KTM MOTOREX', ciudad: 'Manizales', fecha: '11 al 16 - noviembre', fechaInicio: '2026-11-11', fechaFin: '2026-11-16', mes: 'NOVIEMBRE', estado: 'Realizado', origen: 'EXCEL_CCOS' },
  { id: 'FINAL-GP-COLOMBIANO-IRC', nombre: 'FINAL DEL GP COLOMBIANO GRAN PREMIO IRC', ciudad: 'Tocancipa', fecha: '18 al 23 - noviembre', fechaInicio: '2026-11-18', fechaFin: '2026-11-23', mes: 'NOVIEMBRE', estado: 'En Curso', origen: 'EXCEL_CCOS' }
];

// Mapa de corrección para CCOs existentes previamente cargados
const LEGACY_CCO_HEAL_MAP: Record<string, { ciudad: string; fecha: string; fechaInicio: string; fechaFin: string; mes: string }> = {
  '1ER ENCUENTRO NACIONAL SUZUKI': {
    ciudad: 'Tocancipa',
    fecha: '7 - 8 - noviembre',
    fechaInicio: '2026-11-07',
    fechaFin: '2026-11-08',
    mes: 'NOVIEMBRE'
  },
  'EXPO 2 RUEDAS BOGOTA': {
    ciudad: 'Bogota',
    fecha: '28 al 31 octubre',
    fechaInicio: '2026-10-28',
    fechaFin: '2026-10-31',
    mes: 'OCTUBRE'
  },
  'F2R-NITROX-MAYO': {
    ciudad: 'Medellin',
    fecha: '21 al 25-may',
    fechaInicio: '2026-05-21',
    fechaFin: '2026-05-25',
    mes: 'MAYO'
  },
  'BODEGAJE': {
    ciudad: 'Medellin',
    fecha: '11 al 13 - junio',
    fechaInicio: '2026-06-11',
    fechaFin: '2026-06-13',
    mes: 'JUNIO'
  }
};

const OBSOLETE_TEST_CCO_IDS = [
  'AP - ARCHIVO PLANO',
  'AP---ARCHIVO-PLANO'
];

export default function CentrosDeCostoPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [hasAccess, setHasAccess] = useState<boolean | null>(null);
  const [centros, setCentros] = useState<CentroCostoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [estadoFilter, setEstadoFilter] = useState('todos');
  const [mesFilter, setMesFilter] = useState('todos');
  const [ciudadFilter, setCiudadFilter] = useState('todos');
  const [sinPeriodoFilter, setSinPeriodoFilter] = useState(false);

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedCentro, setSelectedCentro] = useState<CentroCostoItem | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  // Form states (Create)
  const [formNombre, setFormNombre] = useState('');
  const [formCiudad, setFormCiudad] = useState('');
  const [formEstado, setFormEstado] = useState('auto');
  const [formFecha, setFormFecha] = useState('');
  const [formFechaInicio, setFormFechaInicio] = useState('');
  const [formFechaFin, setFormFechaFin] = useState('');
  const [formMes, setFormMes] = useState('');
  const [formObservaciones, setFormObservaciones] = useState('');

  // Form states (Edit)
  const [editNombre, setEditNombre] = useState('');
  const [editCiudad, setEditCiudad] = useState('');
  const [editEstado, setEditEstado] = useState('Programado');
  const [editFecha, setEditFecha] = useState('');
  const [editFechaInicio, setEditFechaInicio] = useState('');
  const [editFechaFin, setEditFechaFin] = useState('');
  const [editMes, setEditMes] = useState('');
  const [editObservaciones, setEditObservaciones] = useState('');

  // Check Permissions
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        try {
          const userDoc = await getDoc(doc(db, 'users', user.uid));
          const isSuperAdmin = ['wg12435@hotmail.com', 'walter12345@hotmail.com'].includes(user.email || '');
          if (isSuperAdmin) {
            setHasAccess(true);
            await fetchCentrosCosto(true);
            return;
          }
          if (userDoc.exists()) {
            const data = userDoc.data();
            const interfaces = data.interfaces || [];
            if (
              interfaces.includes('admin') ||
              interfaces.includes('centros-de-costo')
            ) {
              setHasAccess(true);
              await fetchCentrosCosto(true);
            } else {
              setHasAccess(false);
              router.push('/profile');
            }
          } else {
            setHasAccess(false);
            router.push('/profile');
          }
        } catch (e) {
          setHasAccess(false);
        }
      } else {
        setHasAccess(false);
        router.push('/');
      }
    });

    return () => unsubscribe();
  }, [router]);

  // Fetch and Auto-heal from Firestore
  const fetchCentrosCosto = useCallback(async (autoSeedIfEmpty = false) => {
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'centrosCosto'));
      const list: CentroCostoItem[] = [];
      const needsHealBatch: { docId: string; payload: Partial<CentroCostoItem> }[] = [];
      const toDeleteDocs: string[] = [];

      snap.forEach(d => {
        const docId = d.id;
        const data = d.data();
        const rawName = (data.nombre || docId || '').trim().toUpperCase();

        if (OBSOLETE_TEST_CCO_IDS.includes(docId) || OBSOLETE_TEST_CCO_IDS.includes(rawName)) {
          toDeleteDocs.push(docId);
          return;
        }

        if (!rawName || rawName.includes('ARRENDAMIENTO')) {
          return;
        }

        let fecha = data.fecha || (data.fechaInicio ? `${data.fechaInicio}${data.fechaFin ? ` al ${data.fechaFin}` : ''}` : '');
        let fechaInicio = data.fechaInicio || '';
        let fechaFin = data.fechaFin || '';
        let mes = data.mes || '';
        let ciudad = data.ciudad || '';
        let estado = data.estado || 'Programado';
        let observaciones = data.observaciones || data.notas || '';

        let needsUpdate = false;

        // 1. Auto-heal con la semilla canónica de los 50 CCOs oficiales del Excel
        const normRaw = normalizeStr(rawName);
        const normDocId = normalizeStr(docId);
        const canonical = CANONICAL_CCOS_SEED.find(s => {
          const sNorm = normalizeStr(s.nombre);
          const sIdNorm = normalizeStr(s.id);
          const sHyphen = normalizeStr(s.nombre.replace(/[/\\#? ]/g, '-'));
          return sNorm === normRaw || 
                 sIdNorm === normDocId || 
                 sHyphen === normDocId || 
                 sNorm === normDocId ||
                 (normRaw.length > 5 && (sNorm.includes(normRaw) || normRaw.includes(sNorm)));
        }) || (LEGACY_CCO_HEAL_MAP[rawName] ? {
          nombre: rawName,
          ciudad: LEGACY_CCO_HEAL_MAP[rawName].ciudad,
          fecha: LEGACY_CCO_HEAL_MAP[rawName].fecha,
          fechaInicio: LEGACY_CCO_HEAL_MAP[rawName].fechaInicio,
          fechaFin: LEGACY_CCO_HEAL_MAP[rawName].fechaFin,
          mes: LEGACY_CCO_HEAL_MAP[rawName].mes,
          estado: 'Realizado'
        } : undefined);

        if (canonical) {
          if (!ciudad || ciudad === 'N/A') {
            ciudad = canonical.ciudad || 'N/A';
            needsUpdate = true;
          }
          if (!fecha || fecha === 'Por definir') {
            fecha = canonical.fecha;
            needsUpdate = true;
          }
          if ((!fechaInicio || fechaInicio === '') && canonical.fechaInicio) {
            fechaInicio = canonical.fechaInicio;
            needsUpdate = true;
          }
          if ((!fechaFin || fechaFin === '') && canonical.fechaFin) {
            fechaFin = canonical.fechaFin;
            needsUpdate = true;
          }
          if (!mes && canonical.mes) {
            mes = canonical.mes;
            needsUpdate = true;
          }
        }

        // 2. Si aún no tiene fechas ISO pero tiene fecha textual o contexto de mes, parsear automáticamente
        if ((!fechaInicio || !fechaFin) && fecha && fecha !== 'Por definir') {
          const parsed = parseDateRange(fecha, mes);
          if (parsed.start && !fechaInicio) {
            fechaInicio = parsed.start;
            needsUpdate = true;
          }
          if ((parsed.end || parsed.start) && !fechaFin) {
            fechaFin = parsed.end || parsed.start;
            needsUpdate = true;
          }
          if (!mes && parsed.start) {
            const m = parseInt(parsed.start.split('-')[1], 10);
            if (m >= 1 && m <= 12) {
              mes = MESES[m - 1];
              needsUpdate = true;
            }
          }
        }

        // 3. Recalcular estado con base en las fechas reales de inicio/fin y fecha actual de hoy
        const estadoRecalculado = determineEstadoEvento(fechaInicio, fechaFin, estado, fecha, mes);
        if (estadoRecalculado !== estado && estado !== 'Cancelado') {
          estado = estadoRecalculado;
          needsUpdate = true;
        }

        if (needsUpdate) {
          needsHealBatch.push({
            docId,
            payload: {
              ciudad: ciudad || 'N/A',
              fecha: fecha || 'Por definir',
              fechaInicio: fechaInicio || '',
              fechaFin: fechaFin || '',
              mes: mes || '',
              estado: estado,
              actualizadoEl: new Date().toISOString()
            }
          });
        }

        list.push({
          id: docId,
          nombre: rawName,
          ciudad: ciudad || 'N/A',
          estado: estado,
          fecha: fecha || 'Por definir',
          fechaInicio: fechaInicio,
          fechaFin: fechaFin,
          mes: mes || '',
          observaciones: observaciones,
          creadoEl: data.creadoEl || '',
          actualizadoEl: data.actualizadoEl || '',
          origen: data.origen || (canonical ? 'EXCEL_CCOS' : 'SISTEMA')
        });
      });

      // Deduplicar documentos redundantes en Firestore (mismo nombre normalizado y mes)
      const uniqueList: CentroCostoItem[] = [];
      const seenNames = new Map<string, string>(); // normKey -> docId conservado

      for (const item of list) {
        const normKey = `${normalizeStr(item.nombre)}_${normalizeStr(item.mes || '')}`;
        if (seenNames.has(normKey)) {
          // Documento duplicado en Firestore -> marcar para eliminar
          toDeleteDocs.push(item.id);
        } else {
          seenNames.set(normKey, item.id);
          uniqueList.push(item);
        }
      }

      if (toDeleteDocs.length > 0) {
        Promise.all(toDeleteDocs.map(id => deleteDoc(doc(db, 'centrosCosto', id)))).catch(console.error);
      }

      if (needsHealBatch.length > 0) {
        Promise.all(
          needsHealBatch.map(item => setDoc(doc(db, 'centrosCosto', item.docId), item.payload, { merge: true }))
        ).catch(console.error);
      }

      // Si hay menos de 20 CCOs en la base de datos, poblar con los 50 de ccos.xlsx
      if (autoSeedIfEmpty && uniqueList.length < 20) {
        const existingNames = new Set(uniqueList.map(c => normalizeStr(c.nombre)));
        for (const item of CANONICAL_CCOS_SEED) {
          if (!existingNames.has(normalizeStr(item.nombre))) {
            const autoEst = determineEstadoEvento(item.fechaInicio, item.fechaFin, item.estado);
            const newItem: CentroCostoItem = {
              ...item,
              estado: autoEst,
              creadoEl: new Date().toISOString(),
              actualizadoEl: new Date().toISOString()
            };
            uniqueList.push(newItem);
            setDoc(doc(db, 'centrosCosto', item.id), newItem, { merge: true }).catch(console.error);
          }
        }
      }

      // Ordenar SIEMPRE del más reciente al más antiguo (Fecha descendente)
      uniqueList.sort((a, b) => {
        const dateA = getSortDate(a);
        const dateB = getSortDate(b);
        if (dateA !== dateB) {
          return dateB.localeCompare(dateA); // Más reciente primero
        }
        return a.nombre.localeCompare(b.nombre);
      });
      setCentros(uniqueList);
    } catch (err) {
      console.error(err);
      toast({ title: 'Error', description: 'No se pudieron cargar los centros de costo.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  // Import / Synchronize from public/ccos.xlsx
  const handleImportFromExcel = async () => {
    setIsImporting(true);
    try {
      let importedCount = 0;
      let rawData: any[][] = [];

      try {
        const res = await fetch('/ccos.xlsx');
        if (res.ok) {
          const buffer = await res.arrayBuffer();
          const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
          const sheet = wb.Sheets[wb.SheetNames[0]];
          rawData = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false });
        }
      } catch (fetchErr) {
        console.warn('No se pudo leer archivo remoto ccos.xlsx, recurriendo a semilla canónica integrada.', fetchErr);
      }

      if (rawData.length > 5) {
        let currentMonth = 'FEBRERO';
        for (let i = 5; i < rawData.length; i++) {
          const row = rawData[i];
          if (!row || row.length === 0) continue;

          const cellA = row[0] ? String(row[0]).trim() : '';
          if (cellA) {
            const upA = cellA.toUpperCase();
            for (const m of MESES) {
              if (upA.includes(m)) {
                currentMonth = m;
                break;
              }
            }
          }

          // Col 2: Evento (Nombre del CCO)
          const evento = row[2] ? String(row[2]).trim() : '';
          if (!evento || evento.toLowerCase() === 'evento') continue;

          // Col 1: Fecha realización
          const fechaStr = row[1] ? String(row[1]).trim() : '';
          const parsed = parseDateRange(fechaStr, currentMonth);

          // Col 3: Ciudad
          const ciudad = row[3] ? String(row[3]).trim() : 'N/A';

          // Auto-estado según la fecha de finalización
          const estado = determineEstadoEvento(parsed.start, parsed.end, 'Programado');

          const ccoNombre = evento.toUpperCase();
          const docId = `${ccoNombre}-${currentMonth}`.replace(/[/\\#? ]/g, '-');

          const payload: CentroCostoItem = {
            id: docId,
            nombre: ccoNombre,
            ciudad: ciudad,
            estado: estado,
            fecha: fechaStr || 'Por definir',
            fechaInicio: parsed.start,
            fechaFin: parsed.end,
            mes: currentMonth,
            actualizadoEl: new Date().toISOString(),
            origen: 'EXCEL_CCOS'
          };

          await setDoc(doc(db, 'centrosCosto', docId), payload, { merge: true });
          importedCount++;
        }
      } else {
        for (const item of CANONICAL_CCOS_SEED) {
          const autoEst = determineEstadoEvento(item.fechaInicio, item.fechaFin, item.estado);
          const payload = {
            ...item,
            estado: autoEst,
            actualizadoEl: new Date().toISOString()
          };
          await setDoc(doc(db, 'centrosCosto', item.id), payload, { merge: true });
          importedCount++;
        }
      }

      for (const obsId of OBSOLETE_TEST_CCO_IDS) {
        await deleteDoc(doc(db, 'centrosCosto', obsId)).catch(() => {});
      }

      toast({
        title: '¡Sincronización exitosa!',
        description: `Se sincronizaron ${importedCount} centros de costo oficiales con su Ciudad, Periodo y Estado calculado automáticamente.`
      });
      await fetchCentrosCosto(false);
    } catch (err: any) {
      console.error(err);
      toast({
        title: 'Error al sincronizar',
        description: err.message || 'Ocurrió un error al procesar los centros de costo.',
        variant: 'destructive'
      });
    } finally {
      setIsImporting(false);
    }
  };

  // Controladores de sincronización reactiva en vivo de fechas (Create)
  const handleFormFechaChange = (val: string) => {
    setFormFecha(val);
    if (!val || val === 'Por definir') return;
    const parsed = parseDateRange(val, formMes);
    if (parsed.start) {
      setFormFechaInicio(parsed.start);
      setFormFechaFin(parsed.end || parsed.start);
      if (!formMes) {
        const m = parseInt(parsed.start.split('-')[1], 10);
        if (m >= 1 && m <= 12) setFormMes(MESES[m - 1]);
      }
    }
  };

  const handleFormFechaInicioChange = (val: string) => {
    setFormFechaInicio(val);
    if (!formFecha) {
      setFormFecha(formFechaFin ? `${val} al ${formFechaFin}` : val);
    }
  };

  const handleFormFechaFinChange = (val: string) => {
    setFormFechaFin(val);
    if (!formFecha && formFechaInicio) {
      setFormFecha(`${formFechaInicio} al ${val}`);
    }
  };

  const handleFormMesChange = (val: string) => {
    setFormMes(val);
    if (formFecha && (!formFechaInicio || !formFechaFin)) {
      const parsed = parseDateRange(formFecha, val);
      if (parsed.start) {
        if (!formFechaInicio) setFormFechaInicio(parsed.start);
        if (!formFechaFin) setFormFechaFin(parsed.end || parsed.start);
      }
    }
  };

  // Create Single CCO
  const handleCreateCCO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formNombre.trim()) {
      toast({ title: 'Nombre obligatorio', description: 'Por favor ingresa el nombre del Centro de Costo.', variant: 'destructive' });
      return;
    }

    setIsSaving(true);
    try {
      const cleanNombre = formNombre.trim().toUpperCase();
      const docId = cleanNombre.replace(/[/\\#? ]/g, '-');
      
      let finalFecha = formFecha.trim();
      let finalFechaInicio = formFechaInicio.trim();
      let finalFechaFin = formFechaFin.trim();
      let finalMes = formMes.trim().toUpperCase();

      if ((!finalFechaInicio || !finalFechaFin) && finalFecha && finalFecha !== 'Por definir') {
        const parsed = parseDateRange(finalFecha, finalMes);
        if (!finalFechaInicio && parsed.start) finalFechaInicio = parsed.start;
        if (!finalFechaFin && (parsed.end || parsed.start)) finalFechaFin = parsed.end || parsed.start;
      }

      if (!finalFecha && finalFechaInicio) {
        finalFecha = finalFechaFin && finalFechaFin !== finalFechaInicio 
          ? `${finalFechaInicio} al ${finalFechaFin}` 
          : finalFechaInicio;
      }

      if (!finalMes && finalFechaInicio) {
        const m = parseInt(finalFechaInicio.split('-')[1], 10);
        if (m >= 1 && m <= 12) finalMes = MESES[m - 1];
      }

      const calculatedEstado = formEstado === 'auto'
        ? determineEstadoEvento(finalFechaInicio, finalFechaFin, 'Programado', finalFecha, finalMes)
        : formEstado;

      const newCCO: CentroCostoItem = {
        id: docId,
        nombre: cleanNombre,
        ciudad: formCiudad.trim() || 'N/A',
        estado: calculatedEstado,
        fecha: finalFecha || 'Por definir',
        fechaInicio: finalFechaInicio || '',
        fechaFin: finalFechaFin || '',
        mes: finalMes || '',
        observaciones: formObservaciones.trim() || undefined,
        creadoEl: new Date().toISOString(),
        actualizadoEl: new Date().toISOString(),
        origen: 'MANUAL'
      };

      await setDoc(doc(db, 'centrosCosto', docId), newCCO, { merge: true });
      toast({ title: 'Centro de Costo creado', description: `Se registró ${cleanNombre} con éxito en ${formCiudad || 'N/A'}.` });

      setShowCreateModal(false);
      setFormNombre('');
      setFormCiudad('');
      setFormEstado('auto');
      setFormFecha('');
      setFormFechaInicio('');
      setFormFechaFin('');
      setFormMes('');
      setFormObservaciones('');
      await fetchCentrosCosto(false);
    } catch (err) {
      console.error(err);
      toast({ title: 'Error', description: 'No se pudo crear el centro de costo.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  // Open Edit Modal
  const openEdit = (c: CentroCostoItem) => {
    setSelectedCentro(c);
    setEditNombre(c.nombre);
    setEditCiudad(c.ciudad && c.ciudad !== 'N/A' ? c.ciudad : '');
    setEditEstado(c.estado || 'Programado');
    const fTexto = c.fecha && c.fecha !== 'Por definir' ? c.fecha : '';
    setEditFecha(fTexto);

    let fInicio = c.fechaInicio || '';
    let fFin = c.fechaFin || '';
    let fMes = c.mes || '';

    // Auto-parsear si no tiene fechaInicio o fechaFin definidas
    if ((!fInicio || !fFin) && fTexto) {
      const parsed = parseDateRange(fTexto, fMes);
      if (!fInicio && parsed.start) fInicio = parsed.start;
      if (!fFin && (parsed.end || parsed.start)) fFin = parsed.end || parsed.start;
      if (!fMes && parsed.start) {
        const m = parseInt(parsed.start.split('-')[1], 10);
        if (m >= 1 && m <= 12) fMes = MESES[m - 1];
      }
    }

    setEditFechaInicio(fInicio);
    setEditFechaFin(fFin);
    setEditMes(fMes);
    setEditObservaciones(c.observaciones || '');
    setShowEditModal(true);
  };

  // Controladores de sincronización reactiva en vivo de fechas (Edit)
  const handleEditFechaChange = (val: string) => {
    setEditFecha(val);
    if (!val || val === 'Por definir') return;
    const parsed = parseDateRange(val, editMes);
    if (parsed.start) {
      setEditFechaInicio(parsed.start);
      setEditFechaFin(parsed.end || parsed.start);
      if (!editMes) {
        const m = parseInt(parsed.start.split('-')[1], 10);
        if (m >= 1 && m <= 12) setEditMes(MESES[m - 1]);
      }
    }
  };

  const handleEditFechaInicioChange = (val: string) => {
    setEditFechaInicio(val);
    if (!editFecha) {
      setEditFecha(editFechaFin ? `${val} al ${editFechaFin}` : val);
    }
  };

  const handleEditFechaFinChange = (val: string) => {
    setEditFechaFin(val);
    if (!editFecha && editFechaInicio) {
      setEditFecha(`${editFechaInicio} al ${val}`);
    }
  };

  const handleEditMesChange = (val: string) => {
    setEditMes(val);
    if (editFecha && (!editFechaInicio || !editFechaFin)) {
      const parsed = parseDateRange(editFecha, val);
      if (parsed.start) {
        if (!editFechaInicio) setEditFechaInicio(parsed.start);
        if (!editFechaFin) setEditFechaFin(parsed.end || parsed.start);
      }
    }
  };

  // Save Edit
  const handleUpdateCCO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCentro || !editNombre.trim()) return;

    setIsSaving(true);
    try {
      const cleanNombre = editNombre.trim().toUpperCase();
      let finalFecha = editFecha.trim();
      let finalFechaInicio = editFechaInicio.trim();
      let finalFechaFin = editFechaFin.trim();
      let finalMes = editMes.trim().toUpperCase();

      if ((!finalFechaInicio || !finalFechaFin) && finalFecha && finalFecha !== 'Por definir') {
        const parsed = parseDateRange(finalFecha, finalMes);
        if (!finalFechaInicio && parsed.start) finalFechaInicio = parsed.start;
        if (!finalFechaFin && (parsed.end || parsed.start)) finalFechaFin = parsed.end || parsed.start;
      }

      if (!finalFecha && finalFechaInicio) {
        finalFecha = finalFechaFin && finalFechaFin !== finalFechaInicio 
          ? `${finalFechaInicio} al ${finalFechaFin}` 
          : finalFechaInicio;
      }

      if (!finalMes && finalFechaInicio) {
        const m = parseInt(finalFechaInicio.split('-')[1], 10);
        if (m >= 1 && m <= 12) finalMes = MESES[m - 1];
      }

      // Si el usuario no modificó manualmente el estado a Cancelado, verificar si la fechaFin define Realizado/En Curso
      const autoEstado = determineEstadoEvento(finalFechaInicio, finalFechaFin, editEstado, finalFecha, finalMes);

      const updateData = {
        nombre: cleanNombre,
        ciudad: editCiudad.trim() || 'N/A',
        estado: autoEstado,
        fecha: finalFecha || 'Por definir',
        fechaInicio: finalFechaInicio || '',
        fechaFin: finalFechaFin || '',
        mes: finalMes || '',
        observaciones: editObservaciones.trim() || undefined,
        actualizadoEl: new Date().toISOString()
      };

      await setDoc(doc(db, 'centrosCosto', selectedCentro.id), updateData, { merge: true });
      toast({ title: 'Actualizado', description: `Se actualizaron los datos y la ciudad de ${cleanNombre}.` });

      setShowEditModal(false);
      setSelectedCentro(null);
      await fetchCentrosCosto(false);
    } catch (err) {
      console.error(err);
      toast({ title: 'Error', description: 'No se pudo actualizar.', variant: 'destructive' });
    } finally {
      setIsSaving(false);
    }
  };

  // Delete CCO
  const handleDeleteCCO = async (c: CentroCostoItem) => {
    if (!window.confirm(`¿Seguro que deseas eliminar el Centro de Costo "${c.nombre}"?`)) return;

    try {
      await deleteDoc(doc(db, 'centrosCosto', c.id));
      toast({ title: 'Eliminado', description: `Se eliminó ${c.nombre}.` });
      setCentros(prev => prev.filter(item => item.id !== c.id));
    } catch (err) {
      console.error(err);
      toast({ title: 'Error al eliminar', variant: 'destructive' });
    }
  };

  // Export to Excel
  const handleExportExcel = () => {
    const exportData = filteredCentros.map((c, i) => ({
      '#': i + 1,
      'ESTADO': c.estado,
      'CIUDAD': c.ciudad || 'N/A',
      'PERIODO DE PRESTACIÓN DEL SERVICIO': c.fecha,
      'FECHA INICIO': c.fechaInicio || '',
      'FECHA FIN': c.fechaFin || '',
      'CENTRO DE COSTO / EVENTO': c.nombre,
      'MES': c.mes || 'N/A',
      'NOTAS / OBSERVACIONES': c.observaciones || ''
    }));

    const ws = XLSX.utils.json_to_sheet(exportData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Centros_de_Costo');
    XLSX.writeFile(wb, `centros_de_costo_${new Date().toISOString().split('T')[0]}.xlsx`);
    toast({ title: 'Exportado', description: `Se descargó el archivo Excel con ${exportData.length} registros.` });
  };

  // Filtered List - Ordenado siempre del más reciente al más antiguo
  const filteredCentros = useMemo(() => {
    const list = centros.filter(c => {
      if (sinPeriodoFilter && c.fecha && c.fecha !== 'Por definir') {
        return false;
      }
      if (estadoFilter !== 'todos' && c.estado.toLowerCase() !== estadoFilter.toLowerCase()) {
        return false;
      }
      if (mesFilter !== 'todos' && (c.mes || '').toUpperCase() !== mesFilter.toUpperCase()) {
        return false;
      }
      if (ciudadFilter !== 'todos' && (c.ciudad || '').toLowerCase() !== ciudadFilter.toLowerCase()) {
        return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        c.nombre.toLowerCase().includes(q) ||
        (c.ciudad && c.ciudad.toLowerCase().includes(q)) ||
        c.fecha.toLowerCase().includes(q) ||
        (c.mes && c.mes.toLowerCase().includes(q)) ||
        c.estado.toLowerCase().includes(q)
      );
    });

    return list.sort((a, b) => {
      const dateA = getSortDate(a);
      const dateB = getSortDate(b);
      if (dateA !== dateB) {
        return dateB.localeCompare(dateA); // Más reciente primero (descendente)
      }
      return a.nombre.localeCompare(b.nombre);
    });
  }, [centros, searchQuery, estadoFilter, mesFilter, ciudadFilter, sinPeriodoFilter]);

  // KPIs
  const kpis = useMemo(() => {
    const total = centros.length;
    const programados = centros.filter(c => c.estado === 'Programado').length;
    const enCurso = centros.filter(c => c.estado === 'En Curso').length;
    const realizados = centros.filter(c => c.estado === 'Realizado').length;
    const sinPeriodo = centros.filter(c => !c.fecha || c.fecha === 'Por definir').length;
    return { total, programados, enCurso, realizados, sinPeriodo };
  }, [centros]);

  // Unique Meses present in data
  const availableMeses = useMemo(() => {
    const set = new Set<string>();
    centros.forEach(c => {
      if (c.mes) set.add(c.mes.toUpperCase());
    });
    return Array.from(set).sort((a, b) => {
      const idxA = MESES.indexOf(a);
      const idxB = MESES.indexOf(b);
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });
  }, [centros]);

  // Unique Ciudades present in data
  const availableCiudades = useMemo(() => {
    const set = new Set<string>();
    centros.forEach(c => {
      if (c.ciudad && c.ciudad !== 'N/A') set.add(c.ciudad.trim());
    });
    return Array.from(set).sort();
  }, [centros]);

  if (hasAccess === null || loading) {
    return (
      <div className="min-h-screen bg-[#050816] flex items-center justify-center text-white font-inter text-sm uppercase tracking-widest animate-pulse">
        <Loader2 className="w-6 h-6 animate-spin mr-3 text-[#C8102E]" />
        Cargando Centros de Costo...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050816] text-white p-4 md:p-8 font-inter">
      <div className="max-w-7xl mx-auto space-y-6">
        
        {/* TOP BREADCRUMB & HEADER */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1C1C28] pb-5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Link
                href="/cuentas-de-cobro"
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition group"
              >
                <ArrowLeft className="w-3.5 h-3.5 group-hover:-translate-x-0.5 transition" />
                <span>Volver a Cuentas de Cobro</span>
              </Link>
            </div>
            <div className="flex items-center gap-3">
              <div className="p-2 md:p-2.5 bg-amber-950/40 border border-amber-500/30 rounded-xl shrink-0">
                <Building2 className="w-5 h-5 md:w-6 md:h-6 text-amber-400" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg md:text-2xl font-black text-white tracking-wide flex items-center gap-2 flex-wrap">
                  CENTROS DE COSTO
                  <span className="text-[10px] md:text-xs font-bold px-2 py-0.5 rounded-full bg-amber-950/80 text-amber-300 border border-amber-500/40">
                    OFICIAL
                  </span>
                </h1>
                <p className="hidden md:block text-xs text-zinc-400">
                  Gestión integral de eventos y CCOs con Ciudad, Periodo de prestación del servicio y cálculo automático de Estado
                </p>
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-2 md:flex md:items-center gap-2 md:flex-wrap">
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="col-span-2 md:order-last h-11 md:h-auto px-4 py-2.5 rounded-xl bg-[#C8102E] hover:bg-red-700 text-white text-sm md:text-xs font-bold flex items-center justify-center gap-2 transition shadow-lg shadow-red-950/50"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Centro de Costo</span>
            </button>

            <button
              type="button"
              onClick={handleImportFromExcel}
              disabled={isImporting}
              className="h-10 md:h-auto px-3 py-2.5 rounded-xl bg-purple-950/60 hover:bg-purple-900 border border-purple-500/40 text-purple-300 text-xs font-bold flex items-center justify-center gap-2 transition disabled:opacity-50 shadow-md"
              title="Sincronizar centros de costo desde public/ccos.xlsx"
            >
              {isImporting ? (
                <Loader2 className="w-4 h-4 animate-spin text-purple-400" />
              ) : (
                <RefreshCw className="w-4 h-4 text-purple-400" />
              )}
              <span>{isImporting ? 'Sincronizando...' : 'Sincronizar'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportExcel}
              className="h-10 md:h-auto px-3 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300 text-xs font-bold flex items-center justify-center gap-2 transition"
              title="Descargar listado en Excel con Ciudades y Fechas"
            >
              <Download className="w-4 h-4 text-emerald-400" />
              <span>Exportar Excel</span>
            </button>
          </div>
        </div>

        {/* KPIS */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-[#0E0E14] border border-[#1C1C28] rounded-xl p-4">
            <span className="text-zinc-500 text-[11px] font-bold uppercase block">Total CCOs</span>
            <span className="text-2xl font-black text-white font-mono">{kpis.total}</span>
          </div>
          <div className="bg-[#0E0E14] border border-blue-500/20 rounded-xl p-4">
            <span className="text-blue-400/80 text-[11px] font-bold uppercase block">Programados</span>
            <span className="text-2xl font-black text-blue-400 font-mono">{kpis.programados}</span>
          </div>
          <div className="bg-[#0E0E14] border border-cyan-500/20 rounded-xl p-4">
            <span className="text-cyan-400/80 text-[11px] font-bold uppercase block">En Curso</span>
            <span className="text-2xl font-black text-cyan-400 font-mono">{kpis.enCurso}</span>
          </div>
          <div className="bg-[#0E0E14] border border-emerald-500/20 rounded-xl p-4">
            <span className="text-emerald-400/80 text-[11px] font-bold uppercase block">Realizados</span>
            <span className="text-2xl font-black text-emerald-400 font-mono">{kpis.realizados}</span>
          </div>
          <div 
            onClick={() => setSinPeriodoFilter(prev => !prev)}
            className={`border rounded-xl p-4 cursor-pointer transition ${
              sinPeriodoFilter 
                ? 'bg-amber-950/40 border-amber-500 text-amber-300' 
                : kpis.sinPeriodo > 0 
                  ? 'bg-[#0E0E14] border-amber-500/30 hover:border-amber-500/50' 
                  : 'bg-[#0E0E14] border-[#1C1C28]'
            }`}
            title="Filtrar CCOs sin periodo asignado"
          >
            <div className="flex items-center justify-between">
              <span className="text-amber-400/80 text-[11px] font-bold uppercase block">Sin Periodo</span>
              {sinPeriodoFilter && <span className="text-[9px] bg-amber-500 text-black font-black px-1.5 py-0.2 rounded">ACTIVO</span>}
            </div>
            <span className="text-2xl font-black text-amber-400 font-mono">{kpis.sinPeriodo}</span>
          </div>
        </div>

        {/* SEARCH AND FILTERS */}
        <div className="bg-[#0E0E14] border border-[#1C1C28] rounded-2xl p-4 flex flex-col md:flex-row gap-3 items-center justify-between">
          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar evento, ciudad o periodo..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-black/50 border border-[#1C1C28] focus:border-[#C8102E] rounded-xl text-xs text-white outline-none"
            />
          </div>

          <div className="flex flex-col md:flex-row md:items-center gap-2 w-full md:w-auto md:flex-wrap">
            {/* Estado filter */}
            <div className="flex items-center gap-1 bg-black/40 border border-[#1C1C28] rounded-xl p-1 text-xs overflow-x-auto whitespace-nowrap">
              <span className="text-[10px] text-zinc-500 px-2 font-bold uppercase shrink-0">Estado:</span>
              <button
                type="button"
                onClick={() => setEstadoFilter('todos')}
                className={`shrink-0 px-3 py-1.5 md:px-2.5 md:py-1 rounded-lg text-xs font-semibold transition ${
                  estadoFilter === 'todos' ? 'bg-[#C8102E] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Todos
              </button>
              {ESTADOS_DISPONIBLES.map(est => (
                <button
                  key={est.id}
                  type="button"
                  onClick={() => setEstadoFilter(est.id)}
                  className={`shrink-0 px-3 py-1.5 md:px-2 md:py-1 rounded-lg text-xs font-semibold transition ${
                    estadoFilter === est.id ? 'bg-zinc-800 text-white font-bold' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {est.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 md:flex gap-2">
            {/* Ciudad filter */}
            {availableCiudades.length > 0 && (
              <select
                value={ciudadFilter}
                onChange={(e) => setCiudadFilter(e.target.value)}
                className="h-10 md:h-auto w-full md:w-auto bg-black/50 border border-[#1C1C28] rounded-xl px-3 py-1.5 text-xs text-zinc-300 outline-none cursor-pointer"
              >
                <option value="todos">Todas las ciudades</option>
                {availableCiudades.map(c => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            )}

            {/* Mes filter */}
            {availableMeses.length > 0 && (
              <select
                value={mesFilter}
                onChange={(e) => setMesFilter(e.target.value)}
                className="h-10 md:h-auto w-full md:w-auto bg-black/50 border border-[#1C1C28] rounded-xl px-3 py-1.5 text-xs text-zinc-300 outline-none cursor-pointer"
              >
                <option value="todos">Todos los meses</option>
                {availableMeses.map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            )}

            {/* Reset Filter Button */}
            {(estadoFilter !== 'todos' || mesFilter !== 'todos' || ciudadFilter !== 'todos' || sinPeriodoFilter || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setEstadoFilter('todos');
                  setMesFilter('todos');
                  setCiudadFilter('todos');
                  setSinPeriodoFilter(false);
                  setSearchQuery('');
                }}
                className="col-span-2 h-10 md:h-auto px-2.5 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white text-xs transition"
                title="Limpiar filtros"
              >
                Limpiar filtros
              </button>
            )}
            </div>
          </div>
        </div>

        {/* MOBILE CARDS */}
        <div className="md:hidden space-y-3">
          {filteredCentros.length === 0 ? (
            <div className="bg-[#0E0E14] border border-[#1C1C28] rounded-2xl py-10 px-4 text-center text-zinc-500 text-sm">
              <Building2 className="w-8 h-8 text-zinc-600 mx-auto mb-2 opacity-50" />
              No se encontraron Centros de Costo con los filtros actuales.
            </div>
          ) : (
            filteredCentros.map((c) => {
              const estadoObj = ESTADOS_DISPONIBLES.find(e => e.id.toLowerCase() === c.estado.toLowerCase()) || {
                label: c.estado,
                color: 'bg-zinc-800 text-zinc-300 border-zinc-700'
              };
              const hasPeriodo = c.fecha && c.fecha !== 'Por definir';
              const rango = c.fechaInicio && c.fechaFin
                ? { start: c.fechaInicio, end: c.fechaFin }
                : parseDateRange(c.fecha, c.mes || '');
              return (
                <div key={`m-${c.id}`} className="bg-[#0E0E14] border border-[#1C1C28] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border ${estadoObj.color}`}>
                      <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                      {estadoObj.label}
                    </span>
                    {c.mes && (
                      <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-zinc-800 text-zinc-300 border border-zinc-700">
                        {c.mes}
                      </span>
                    )}
                  </div>

                  <h3 className="font-black text-white text-base leading-snug uppercase break-words">{c.nombre}</h3>

                  <div className="grid grid-cols-1 gap-1.5 text-sm">
                    <div className="flex items-center gap-2 text-zinc-300">
                      <MapPin className="w-4 h-4 text-rose-500 shrink-0" />
                      <span>{c.ciudad || 'N/A'}</span>
                    </div>
                    <div className="flex items-start gap-2 text-zinc-300">
                      <Calendar className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                      {hasPeriodo ? (
                        <div>
                          <span className="font-semibold text-zinc-200">{c.fecha}</span>
                          {rango.start && (
                            <span className="block text-[11px] text-zinc-500 font-mono">
                              {rango.start}{rango.end && rango.end !== rango.start ? ` al ${rango.end}` : ''}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-amber-300 font-semibold">Periodo por definir</span>
                      )}
                    </div>
                  </div>

                  {c.observaciones && (
                    <div className="text-xs bg-black/40 px-3 py-2 rounded-lg border border-zinc-800/80">
                      <span className="text-amber-400 font-bold">Nota: </span>
                      <span className="text-zinc-400">{c.observaciones}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="h-10 rounded-xl bg-amber-950/40 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
                    >
                      <Edit3 className="w-4 h-4" /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCCO(c)}
                      className="h-10 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
                    >
                      <Trash2 className="w-4 h-4" /> Eliminar
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* MAIN TABLE */}
        <div className="hidden md:block bg-[#0E0E14] border border-[#1C1C28] rounded-2xl overflow-hidden shadow-2xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-black/60 border-b border-[#1C1C28] text-zinc-400 font-bold uppercase tracking-wider">
                <tr>
                  <th className="py-3.5 px-4 w-12 text-center">#</th>
                  <th className="py-3.5 px-4">Estado</th>
                  <th className="py-3.5 px-4">Ciudad</th>
                  <th className="py-3.5 px-4">Periodo de prestación del servicio</th>
                  <th className="py-3.5 px-4">Centro de Costo / Evento</th>
                  <th className="py-3.5 px-4 text-center">Mes</th>
                  <th className="py-3.5 px-4 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1C1C28]/60 text-zinc-300">
                {filteredCentros.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-zinc-500">
                      <Building2 className="w-8 h-8 text-zinc-600 mx-auto mb-2 opacity-50" />
                      <p className="font-semibold">No se encontraron Centros de Costo con los filtros actuales.</p>
                      <p className="text-[11px] mt-1 text-zinc-600">
                        Haz clic en &quot;Sincronizar ccos.xlsx&quot; para restaurar todos los eventos oficiales o crea uno nuevo.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredCentros.map((c, index) => {
                    const estadoObj = ESTADOS_DISPONIBLES.find(e => e.id.toLowerCase() === c.estado.toLowerCase()) || {
                      label: c.estado,
                      color: 'bg-zinc-800 text-zinc-300 border-zinc-700'
                    };

                    const hasPeriodo = c.fecha && c.fecha !== 'Por definir';

                    return (
                      <tr key={c.id} className="hover:bg-zinc-900/50 transition">
                        <td className="py-3 px-4 font-mono text-zinc-500 text-center font-bold">
                          {index + 1}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border ${estadoObj.color}`}>
                            <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                            {estadoObj.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 text-zinc-300 font-medium">
                            <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                            <span>{c.ciudad || 'N/A'}</span>
                          </div>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {hasPeriodo ? (
                            <div className="flex items-center gap-2">
                              <Calendar className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                              <div className="flex flex-col">
                                <span className="font-semibold text-zinc-200">
                                  {c.fecha}
                                </span>
                                {c.fechaInicio && c.fechaFin ? (
                                  <span className="text-[10px] text-zinc-500 font-mono">
                                    {c.fechaInicio} {c.fechaInicio !== c.fechaFin ? `al ${c.fechaFin}` : ''}
                                  </span>
                                ) : (
                                  (() => {
                                    const autoP = parseDateRange(c.fecha, c.mes || '');
                                    return autoP.start ? (
                                      <span className="text-[10px] text-zinc-500 font-mono">
                                        {autoP.start} {autoP.end && autoP.end !== autoP.start ? `al ${autoP.end}` : ''}
                                      </span>
                                    ) : null;
                                  })()
                                )}
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-950/40 hover:bg-amber-900/60 text-amber-300 border border-amber-500/30 transition group"
                              title="Haga clic para asignar periodo de prestación del servicio"
                            >
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 group-hover:scale-110 transition" />
                              <span>Por definir (Asignar)</span>
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span className="font-bold text-white text-sm tracking-wide block uppercase">
                            {c.nombre}
                          </span>
                          {c.observaciones && (
                            <div className="mt-1 text-[11px] text-zinc-300 bg-black/40 px-2.5 py-1 rounded-lg border border-zinc-800/80 font-normal flex items-start gap-1">
                              <span className="text-amber-400 font-bold shrink-0">Nota:</span>
                              <span className="text-zinc-400">{c.observaciones}</span>
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center whitespace-nowrap">
                          {c.mes ? (
                            <span className="px-2.5 py-0.5 rounded text-[10px] font-bold bg-zinc-800 text-zinc-300 border border-zinc-700">
                              {c.mes}
                            </span>
                          ) : (
                            <span className="text-zinc-600 text-[11px]">-</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              title="Modificar Centro de Costo, Ciudad y Fechas"
                              className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-400 border border-amber-500/30 transition"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCCO(c)}
                              title="Eliminar Centro de Costo"
                              className="p-1.5 rounded-lg bg-zinc-800 hover:bg-red-950 text-red-400 border border-red-500/30 transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

      </div>

      {/* MODAL 1: CREAR CENTRO DE COSTO */}
      <AnimatePresence>
        {showCreateModal && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-[#12121A] border border-[#C8102E]/40 rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl"
            >
              <div className="p-5 border-b border-[#1C1C28] flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-red-950/60 border border-red-500/40 rounded-xl">
                    <Plus className="w-5 h-5 text-[#C8102E]" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white">NUEVO CENTRO DE COSTO</h3>
                    <p className="text-xs text-zinc-400">Registra un nuevo CCO o evento para el sistema</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateCCO} className="p-5 space-y-4">
                {/* Nombre */}
                <div>
                  <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                    Nombre del Centro de Costo / Evento <span className="text-[#C8102E]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ej. COPA STUNT COLOMBIA MEDELLIN"
                    value={formNombre}
                    onChange={(e) => setFormNombre(e.target.value.toUpperCase())}
                    className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-[#C8102E] rounded-xl text-xs text-white uppercase outline-none"
                    autoFocus
                  />
                </div>

                {/* Ciudad y Mes */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                      Ciudad
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Ej. Medellín, Bogotá, Cali..."
                        value={formCiudad}
                        onChange={(e) => setFormCiudad(e.target.value)}
                        className="w-full pl-9 pr-3 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-[#C8102E] rounded-xl text-xs text-white outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                      Mes
                    </label>
                    <select
                      value={formMes}
                      onChange={(e) => handleFormMesChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-[#C8102E] rounded-xl text-xs text-white outline-none cursor-pointer"
                    >
                      <option value="">[ Seleccionar Mes ]</option>
                      {MESES.map(m => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Estado */}
                <div>
                  <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                    Estado
                  </label>
                  <select
                    value={formEstado}
                    onChange={(e) => setFormEstado(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-[#C8102E] rounded-xl text-xs text-white outline-none cursor-pointer"
                  >
                    <option value="auto">⚡ Automático (Según las fechas)</option>
                    {ESTADOS_DISPONIBLES.map(est => (
                      <option key={est.id} value={est.id}>{est.label}</option>
                    ))}
                  </select>
                </div>

                {/* Periodo de prestación del servicio */}
                <div className="bg-black/30 border border-[#1C1C28] rounded-xl p-3.5 space-y-2.5">
                  <label className="text-xs font-bold text-[#C8102E] uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#C8102E]" />
                    Periodo de prestación del servicio
                  </label>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[10px] text-zinc-400">Descripción del periodo / rango:</span>
                      {formFechaInicio && (
                        <span className="text-[10px] text-[#C8102E] font-mono">
                          Auto: {formFechaInicio} {formFechaFin && formFechaFin !== formFechaInicio ? `al ${formFechaFin}` : ''}
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      placeholder="Ej. 07 al 13-feb o 15 de Marzo"
                      value={formFecha}
                      onChange={(e) => handleFormFechaChange(e.target.value)}
                      className="w-full px-3 py-2 bg-black/60 border border-[#1C1C28] focus:border-[#C8102E] rounded-lg text-xs text-white outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <span className="text-[10px] text-zinc-400 block mb-0.5">Fecha inicio (YYYY-MM-DD):</span>
                      <input
                        type="date"
                        value={formFechaInicio}
                        onChange={(e) => handleFormFechaInicioChange(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-black/60 border border-[#1C1C28] focus:border-[#C8102E] rounded-lg text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-zinc-400 block mb-0.5">Fecha fin (YYYY-MM-DD):</span>
                      <input
                        type="date"
                        value={formFechaFin}
                        onChange={(e) => handleFormFechaFinChange(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-black/60 border border-[#1C1C28] focus:border-[#C8102E] rounded-lg text-xs text-white outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Notas / Observaciones */}
                <div>
                  <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                    Notas / Observaciones (Opcional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Escribe notas u observaciones adicionales sobre el evento..."
                    value={formObservaciones}
                    onChange={(e) => setFormObservaciones(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-[#C8102E] rounded-xl text-xs text-white outline-none resize-none placeholder-zinc-600"
                  />
                </div>

                <div className="sticky bottom-0 p-4 bg-[#0c0c12] border-t border-[#1C1C28] grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2 -mx-5 -mb-5">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-5 py-2.5 rounded-xl bg-[#C8102E] hover:bg-red-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-red-950/50"
                  >
                    {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Guardar Centro de Costo</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 2: EDITAR CENTRO DE COSTO, CIUDAD Y PERIODO */}
      <AnimatePresence>
        {showEditModal && selectedCentro && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-[#12121A] border border-amber-500/40 rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto shadow-2xl"
            >
              <div className="p-5 border-b border-[#1C1C28] flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-amber-950/60 border border-amber-500/40 rounded-xl">
                    <Edit3 className="w-5 h-5 text-amber-400" />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-white">MODIFICAR CENTRO DE COSTO</h3>
                    <p className="text-xs text-zinc-400">Actualiza el nombre, ciudad, estado o periodo del CCO</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleUpdateCCO} className="p-5 space-y-4">
                {/* Nombre */}
                <div>
                  <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                    Nombre del Centro de Costo / Evento <span className="text-[#C8102E]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={editNombre}
                    onChange={(e) => setEditNombre(e.target.value.toUpperCase())}
                    className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-amber-500 rounded-xl text-xs text-white uppercase outline-none"
                  />
                </div>

                {/* Ciudad y Mes */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                      Ciudad
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        placeholder="Ej. Medellín, Bogotá..."
                        value={editCiudad}
                        onChange={(e) => setEditCiudad(e.target.value)}
                        className="w-full pl-9 pr-3 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-amber-500 rounded-xl text-xs text-white outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                      Mes
                    </label>
                    <select
                      value={editMes}
                      onChange={(e) => handleEditMesChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-amber-500 rounded-xl text-xs text-white outline-none cursor-pointer"
                    >
                      <option value="">[ Sin Mes ]</option>
                      {MESES.map(m => (
                        <option key={m} value={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Estado */}
                <div>
                  <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                    Estado
                  </label>
                  <select
                    value={editEstado}
                    onChange={(e) => setEditEstado(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-amber-500 rounded-xl text-xs text-white outline-none cursor-pointer"
                  >
                    {ESTADOS_DISPONIBLES.map(est => (
                      <option key={est.id} value={est.id}>{est.label}</option>
                    ))}
                  </select>
                </div>

                {/* Periodo de prestación del servicio */}
                <div className="bg-black/30 border border-[#1C1C28] rounded-xl p-3.5 space-y-2.5">
                  <label className="text-xs font-bold text-amber-400 uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-amber-400" />
                    Periodo de prestación del servicio
                  </label>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[10px] text-zinc-400">Descripción del periodo / rango:</span>
                      {editFechaInicio && (
                        <span className="text-[10px] text-amber-400 font-mono">
                          Auto: {editFechaInicio} {editFechaFin && editFechaFin !== editFechaInicio ? `al ${editFechaFin}` : ''}
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      placeholder="Ej. 07 al 13-feb o 15 de Marzo"
                      value={editFecha}
                      onChange={(e) => handleEditFechaChange(e.target.value)}
                      className="w-full px-3 py-2 bg-black/60 border border-[#1C1C28] focus:border-amber-500 rounded-lg text-xs text-white outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <span className="text-[10px] text-zinc-400 block mb-0.5">Fecha inicio (YYYY-MM-DD):</span>
                      <input
                        type="date"
                        value={editFechaInicio}
                        onChange={(e) => handleEditFechaInicioChange(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-black/60 border border-[#1C1C28] focus:border-amber-500 rounded-lg text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <span className="text-[10px] text-zinc-400 block mb-0.5">Fecha fin (YYYY-MM-DD):</span>
                      <input
                        type="date"
                        value={editFechaFin}
                        onChange={(e) => handleEditFechaFinChange(e.target.value)}
                        className="w-full px-2.5 py-1.5 bg-black/60 border border-[#1C1C28] focus:border-amber-500 rounded-lg text-xs text-white outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Notas / Observaciones */}
                <div>
                  <label className="text-xs font-bold text-zinc-300 uppercase tracking-wider block mb-1">
                    Notas / Observaciones (Opcional)
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Escribe notas u observaciones adicionales sobre el evento..."
                    value={editObservaciones}
                    onChange={(e) => setEditObservaciones(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-black/50 border border-[#1C1C28] focus:border-amber-500 rounded-xl text-xs text-white outline-none resize-none placeholder-zinc-600"
                  />
                </div>

                <div className="sticky bottom-0 p-4 bg-[#0c0c12] border-t border-[#1C1C28] grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2 -mx-5 -mb-5">
                  <button
                    type="button"
                    onClick={() => setShowEditModal(false)}
                    className="px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 text-xs font-bold"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-amber-950/50"
                  >
                    {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Guardar Cambios</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
}
