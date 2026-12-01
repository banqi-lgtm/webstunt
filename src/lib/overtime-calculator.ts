import { isDominicalOFestivoColombia } from './colombian-holidays';

export interface HorarioLaboralStaff {
  diasLaborales?: number[]; // [1, 2, 3, 4, 5, 6] (1=Lunes, ..., 6=Sábado, 0=Domingo descanso)
  horaEntradaDefecto?: string; // "08:00"
  horaSalidaDefecto?: string; // "16:00" (7h trabajo + 1h descanso)
  minutosDescansoDefecto?: number; // 60
  jornadaDiariaHoras?: number; // 7 (Estándar legal actual 42h semanales / 6 días)
  horasSemanales?: number; // 42
  valorHoraOrdinaria?: number; // Valor hora en pesos COP
}

export interface InputTurnoStaff {
  fecha: string; // YYYY-MM-DD
  fechaFin?: string; // YYYY-MM-DD (Obligatorio si la salida es menor a la entrada / cruza medianoche)
  horaEntrada: string; // "HH:mm"
  horaSalida: string; // "HH:mm"
  minutosDescanso?: number; // default 0 o minutos indicados
  horarioLaboral?: HorarioLaboralStaff;
}

export interface ResultadoCalculoHoras {
  horasTotalesEfectivas: number; // Tiempo trabajado real descontando descanso
  horasBrutasEstancia: number; // Tiempo total de presencia (salida - entrada)
  horasDescanso: number; // Minutos de descanso convertidos a horas
  horasFaltantes: number; // Horas que faltaron para cumplir la jornada ordinaria de 7h
  
  // Ordinarias en días hábiles (Lunes a Sábado no festivos)
  horasOrdinariasDiurnas: number; // 06:00 a 19:00 dentro de las 7h (1.0x)
  horasRecargoNocturno: number; // 19:00 a 06:00 dentro de las 7h (+0.35x)
  
  // Extras en días hábiles
  horasExtraDiurna: number; // HED (+0.25x / 1.25x) - Superan 7h de día (06:00 a 19:00)
  horasExtraNocturna: number; // HEN (+0.75x / 1.75x) - Superan 7h de noche (19:00 a 06:00)
  
  // Domingos
  horasDominicalOrdinaria: number; // Primeras 7h en domingo (+0.75x / 1.75x)
  horasExtraDominicalDiurna: number; // Domingo superando 7h diurna (+1.00x / 2.00x)
  horasExtraDominicalNocturna: number; // Domingo superando 7h nocturna (+1.50x / 2.50x)
  
  // Festivos oficiales Colombia
  horasFestivoOrdinaria: number; // Primeras 7h en festivo (+0.75x / 1.75x)
  horasExtraFestivoDiurna: number; // Festivo superando 7h diurna (+1.00x / 2.00x)
  horasExtraFestivoNocturna: number; // Festivo superando 7h nocturna (+1.50x / 2.50x)
  
  // Totales consolidados
  totalHorasOrdinarias: number; // Ordinarias diurnas + dominicales ordinarias + festivas ordinarias
  totalHorasExtras: number; // HED + HEN + Extras Dominicales + Extras Festivas
  totalHorasDominicalesYFestivas: number; // Toda hora en domingo o festivo
  
  fechaFin?: string;
  cruzaMedianoche: boolean;
  
  esDomingo: boolean;
  esFestivo: boolean;
  esDominicalOFestivo: boolean;
  nombreFestivo?: string;
  esDescanso: boolean; // Día sin turno trabajado
  
  valorEstimadoTotal?: number;
  desgloseTexto: string[];
}

/**
 * Normaliza cualquier formato de hora (24h o 12h con AM/PM) a "HH:mm" estricto (00:00 - 23:59).
 * Crucial para diferenciar con total exactitud:
 * - "12:00 AM" / "12:00 a. m." -> "00:00" (Medianoche)
 * - "12:00 PM" / "12:00 p. m." -> "12:00" (Mediodía)
 * - "24:00" -> "00:00" (Medianoche)
 */
export function normalizeHora(horaStr: string): string {
  if (!horaStr) return '00:00';
  const clean = horaStr.trim().toLowerCase();

  const isPm = clean.includes('pm') || clean.includes('p.m.') || clean.includes('p. m.');
  const isAm = clean.includes('am') || clean.includes('a.m.') || clean.includes('a. m.');

  const match = clean.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '00:00';

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);

  if (isAm) {
    if (hours === 12) hours = 0; // 12:00 AM es 00:00 (Medianoche)
  } else if (isPm) {
    if (hours < 12) hours += 12; // 01:00 PM -> 13:00, 12:00 PM se mantiene en 12:00 (Mediodía)
  } else {
    if (hours === 24) hours = 0; // 24:00 es 00:00 (Medianoche)
  }

  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

/**
 * Obtiene información detallada sobre el periodo del día y aclaración para 12 AM vs 12 PM.
 */
export function getInfoPeriodoHora(horaStr: string): {
  normalized: string;
  hora12: string;
  ampm: 'AM' | 'PM';
  label: string;
  isMediodia: boolean;
  isMedianoche: boolean;
  icono: 'sol' | 'luna';
} {
  const normalized = normalizeHora(horaStr);
  const [hStr, mStr] = normalized.split(':');
  const h = parseInt(hStr, 10);
  const m = mStr || '00';

  const isMedianoche = h === 0 && m === '00';
  const isMediodia = h === 12 && m === '00';

  const ampm: 'AM' | 'PM' = h >= 12 ? 'PM' : 'AM';
  const h12Num = h % 12 === 0 ? 12 : h % 12;
  const h12 = `${String(h12Num).padStart(2, '0')}:${m} ${ampm}`;

  let label = '';
  let icono: 'sol' | 'luna' = 'sol';

  if (isMedianoche) {
    label = '12:00 AM (Medianoche)';
    icono = 'luna';
  } else if (isMediodia) {
    label = '12:00 PM (Mediodía)';
    icono = 'sol';
  } else if (h === 0 || h < 6) {
    label = `${h12} (Madrugada)`;
    icono = 'luna';
  } else if (h < 12) {
    label = `${h12} (Mañana)`;
    icono = 'sol';
  } else if (h < 18) {
    label = `${h12} (Tarde)`;
    icono = 'sol';
  } else {
    label = `${h12} (Noche)`;
    icono = 'luna';
  }

  return {
    normalized,
    hora12: h12,
    ampm,
    label,
    isMediodia,
    isMedianoche,
    icono,
  };
}

/**
 * Formatea una hora para visualización humana inequívoca.
 * Evita confusiones entre mediodía y medianoche:
 * - "00:00" -> "12:00 AM (Medianoche)"
 * - "12:00" -> "12:00 PM (Mediodía)"
 * - "08:00" -> "08:00 AM"
 * - "16:00" -> "04:00 PM"
 */
export function formatHora12(horaStr: string, includeNote = true): string {
  if (!horaStr) return '';
  const info = getInfoPeriodoHora(horaStr);
  return includeNote ? info.label : info.hora12;
}

/**
 * Convierte cadena "YYYY-MM-DD" y "HH:mm" (o con AM/PM) en un objeto Date en hora local.
 */
function parseDateTime(fechaStr: string, horaStr: string): Date {
  const [y, m, d] = fechaStr.split('-').map(Number);
  const normalized = normalizeHora(horaStr);
  const [h, min] = normalized.split(':').map(Number);
  return new Date(y, m - 1, d, h || 0, min || 0, 0, 0);
}

/**
 * Retorna la fecha del día siguiente en formato "YYYY-MM-DD".
 */
export function getDiaSiguiente(fechaYMD: string): string {
  if (!fechaYMD) return '';
  const [y, m, d] = fechaYMD.split('-').map(Number);
  const nextDate = new Date(y, m - 1, d + 1);
  return `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-${String(nextDate.getDate()).padStart(2, '0')}`;
}

/**
 * Convierte hora "HH:mm" o "HH:mm AM/PM" a minutos totales del día (0 a 1439).
 */
export function horaAMinutos(horaStr: string): number {
  if (!horaStr) return 0;
  const norm = normalizeHora(horaStr);
  const [h, m] = norm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Redondea a 2 decimales para evitar artefactos de punto flotante en minutos.
 */
function toHoras(minutos: number): number {
  return Math.round((minutos / 60) * 100) / 100;
}

/**
 * Calcula con precisión legal colombiana las horas laborales basadas en la
 * JORNADA ORDINARIA DE 7 HORAS DIARIAS (Ley 2101 / 42 horas semanales).
 * 
 * Reglas:
 * 1. Jornada ordinaria máxima diaria: 7 horas efectivas (420 min).
 * 2. Cada minuto de trabajo efectivo por encima de 420 min es HORA EXTRA.
 * 3. Descanso: Se descuenta limpiamente del tiempo bruto sin fraccionar minutos.
 * 4. Días domingos: Considerados descanso legal. Si se trabajan, reciben recargo dominical (+75%) en ordinarias y 100%/150% en extras.
 * 5. Días festivos oficiales de Colombia: Identificados automáticamente con recargo festivo (+75%) en ordinarias y 100%/150% en extras.
 * 6. Horas faltantes: Si en día hábil laborado cumple menos de 7h, se calcula la diferencia.
 * 7. Turnos que cruzan la medianoche: Si horaSalida < horaEntrada, se exige fechaFin para calcular los días exactos.
 */
export function calculateOvertimeColombia(input: InputTurnoStaff): ResultadoCalculoHoras {
  const {
    fecha,
    fechaFin,
    horaEntrada,
    horaSalida,
    minutosDescanso = 0,
    horarioLaboral = {},
  } = input;

  // Jornada diaria ordinaria: 7 horas por defecto (420 min)
  const jornadaMaxHoras = horarioLaboral.jornadaDiariaHoras && horarioLaboral.jornadaDiariaHoras > 0
    ? horarioLaboral.jornadaDiariaHoras
    : 7;
  const jornadaMaxMinutos = jornadaMaxHoras * 60;

  const valorHora = horarioLaboral.valorHoraOrdinaria || 0;

  let start = parseDateTime(fecha, horaEntrada);
  let end: Date;

  if (fechaFin) {
    end = parseDateTime(fechaFin, horaSalida);
  } else {
    end = parseDateTime(fecha, horaSalida);
    // Si la salida es menor o igual a la entrada, el turno cruzó la medianoche (+24h)
    if (end.getTime() <= start.getTime()) {
      end = new Date(end.getTime() + 24 * 60 * 60 * 1000);
    }
  }

  // Detectar si el turno termina en una fecha diferente (cruza medianoche)
  const cruzaMedianoche = Boolean(
    start.getFullYear() !== end.getFullYear() ||
    start.getMonth() !== end.getMonth() ||
    start.getDate() !== end.getDate()
  );

  const fechaFinCalculada = fechaFin || `${end.getFullYear()}-${String(end.getMonth() + 1).padStart(2, '0')}-${String(end.getDate()).padStart(2, '0')}`;

  // 1. Minutos brutos de presencia
  const diffMs = end.getTime() - start.getTime();
  const totalMinutosBrutos = Math.max(0, Math.round(diffMs / 60000));

  // 2. Descuento limpio de descanso
  const descansoRealMinutos = Math.min(Math.max(0, Number(minutosDescanso) || 0), totalMinutosBrutos);
  const totalMinutosEfectivos = Math.max(0, totalMinutosBrutos - descansoRealMinutos);

  // Información del día de inicio
  const festivoInfoInicial = isDominicalOFestivoColombia(fecha);
  const dateObjInicial = new Date(start);
  const esDomingoInicial = dateObjInicial.getDay() === 0;
  const esFestivoInicial = Boolean(festivoInfoInicial.esDominicalOFestivo && !esDomingoInicial);

  // Si no hay tiempo trabajado, es un descanso
  if (totalMinutosEfectivos === 0) {
    return {
      horasTotalesEfectivas: 0,
      horasBrutasEstancia: 0,
      horasDescanso: toHoras(descansoRealMinutos),
      horasFaltantes: 0,
      horasOrdinariasDiurnas: 0,
      horasRecargoNocturno: 0,
      horasExtraDiurna: 0,
      horasExtraNocturna: 0,
      horasDominicalOrdinaria: 0,
      horasExtraDominicalDiurna: 0,
      horasExtraDominicalNocturna: 0,
      horasFestivoOrdinaria: 0,
      horasExtraFestivoDiurna: 0,
      horasExtraFestivoNocturna: 0,
      totalHorasOrdinarias: 0,
      totalHorasExtras: 0,
      totalHorasDominicalesYFestivas: 0,
      fechaFin: fechaFinCalculada,
      cruzaMedianoche,
      esDomingo: esDomingoInicial,
      esFestivo: esFestivoInicial,
      esDominicalOFestivo: festivoInfoInicial.esDominicalOFestivo,
      nombreFestivo: festivoInfoInicial.nombreFestivo,
      esDescanso: true,
      valorEstimadoTotal: 0,
      desgloseTexto: [esDomingoInicial ? 'Descanso Dominical' : esFestivoInicial ? `Descanso Festivo (${festivoInfoInicial.nombreFestivo || 'Festivo'})` : 'Día de Descanso'],
    };
  }

  // Acumuladores en minutos
  let minOrdinariosDiurnos = 0;
  let minRecargoNocturno = 0;
  let minExtraDiurna = 0;
  let minExtraNocturna = 0;
  let minDominicalOrdinaria = 0;
  let minExtraDominicalDiurna = 0;
  let minExtraDominicalNocturna = 0;
  let minFestivoOrdinaria = 0;
  let minExtraFestivoDiurna = 0;
  let minExtraFestivoNocturna = 0;

  // Analizamos cada minuto efectivo trabajado secuencialmente.
  // El descanso se asume tomado durante la mitad del turno; por ende,
  // evaluamos los minutos efectivos mapeados a lo largo de la jornada.
  let minutosEfectivosAcumulados = 0;

  for (let m = 0; m < totalMinutosBrutos; m++) {
    // Si ya completamos todos los minutos efectivos posibles (el resto fue descanso)
    if (minutosEfectivosAcumulados >= totalMinutosEfectivos) {
      break;
    }

    const currentMoment = new Date(start.getTime() + m * 60 * 1000);
    const minuteDateKey = `${currentMoment.getFullYear()}-${String(currentMoment.getMonth() + 1).padStart(2, '0')}-${String(currentMoment.getDate()).padStart(2, '0')}`;
    const diaInfo = isDominicalOFestivoColombia(minuteDateKey);
    const dayOfWeek = currentMoment.getDay();
    const esDomingoMinuto = dayOfWeek === 0;
    const esFestivoMinuto = Boolean(diaInfo.esDominicalOFestivo && !esDomingoMinuto);

    const hourOfDay = currentMoment.getHours();
    // Diurno: 06:00 a 18:59 (6:00 AM a 7:00 PM)
    // Nocturno: 19:00 a 05:59 (7:00 PM a 6:00 AM)
    const esDiurno = hourOfDay >= 6 && hourOfDay < 19;

    // ¿Es minuto ordinario o minuto extra?
    // Las primeras 7 horas (420 min) de trabajo efectivo son ORDINARIAS.
    // Del minuto 421 en adelante son EXTRAS.
    const esMinutoOrdinario = minutosEfectivosAcumulados < jornadaMaxMinutos;

    if (esMinutoOrdinario) {
      if (esDomingoMinuto) {
        minDominicalOrdinaria++;
        if (!esDiurno) {
          minRecargoNocturno++; // Recargo nocturno adicional en domingo ordinario
        }
      } else if (esFestivoMinuto) {
        minFestivoOrdinaria++;
        if (!esDiurno) {
          minRecargoNocturno++; // Recargo nocturno adicional en festivo ordinario
        }
      } else {
        if (esDiurno) {
          minOrdinariosDiurnos++;
        } else {
          minRecargoNocturno++;
        }
      }
    } else {
      // Es hora extra (superó las 7 horas diarias efectivas)
      if (esDomingoMinuto) {
        if (esDiurno) {
          minExtraDominicalDiurna++;
        } else {
          minExtraDominicalNocturna++;
        }
      } else if (esFestivoMinuto) {
        if (esDiurno) {
          minExtraFestivoDiurna++;
        } else {
          minExtraFestivoNocturna++;
        }
      } else {
        if (esDiurno) {
          minExtraDiurna++;
        } else {
          minExtraNocturna++;
        }
      }
    }

    minutosEfectivosAcumulados++;
  }

  // Horas faltantes si en día hábil no completó las 7 horas ordinarias
  let minFaltantes = 0;
  if (!esDomingoInicial && !esFestivoInicial && totalMinutosEfectivos < jornadaMaxMinutos) {
    minFaltantes = jornadaMaxMinutos - totalMinutosEfectivos;
  }

  // Conversión a horas
  const horasTotalesEfectivas = toHoras(totalMinutosEfectivos);
  const horasBrutasEstancia = toHoras(totalMinutosBrutos);
  const horasDescanso = toHoras(descansoRealMinutos);
  const horasFaltantes = toHoras(minFaltantes);

  const horasOrdinariasDiurnas = toHoras(minOrdinariosDiurnos);
  const horasRecargoNocturno = toHoras(minRecargoNocturno);
  const horasExtraDiurna = toHoras(minExtraDiurna);
  const horasExtraNocturna = toHoras(minExtraNocturna);
  const horasDominicalOrdinaria = toHoras(minDominicalOrdinaria);
  const horasExtraDominicalDiurna = toHoras(minExtraDominicalDiurna);
  const horasExtraDominicalNocturna = toHoras(minExtraDominicalNocturna);
  const horasFestivoOrdinaria = toHoras(minFestivoOrdinaria);
  const horasExtraFestivoDiurna = toHoras(minExtraFestivoDiurna);
  const horasExtraFestivoNocturna = toHoras(minExtraFestivoNocturna);

  const totalHorasOrdinarias = toHoras(
    minOrdinariosDiurnos + minDominicalOrdinaria + minFestivoOrdinaria
  );

  const totalHorasExtras = toHoras(
    minExtraDiurna + minExtraNocturna + 
    minExtraDominicalDiurna + minExtraDominicalNocturna +
    minExtraFestivoDiurna + minExtraFestivoNocturna
  );

  const totalHorasDominicalesYFestivas = toHoras(
    minDominicalOrdinaria + minExtraDominicalDiurna + minExtraDominicalNocturna +
    minFestivoOrdinaria + minExtraFestivoDiurna + minExtraFestivoNocturna
  );

  // Valor económico estimado en COP
  let valorEstimadoTotal = 0;
  if (valorHora > 0) {
    valorEstimadoTotal = Math.round(
      horasOrdinariasDiurnas * valorHora * 1.0 +
      horasRecargoNocturno * valorHora * 0.35 +
      horasExtraDiurna * valorHora * 1.25 +
      horasExtraNocturna * valorHora * 1.75 +
      horasDominicalOrdinaria * valorHora * 1.75 +
      horasExtraDominicalDiurna * valorHora * 2.0 +
      horasExtraDominicalNocturna * valorHora * 2.5 +
      horasFestivoOrdinaria * valorHora * 1.75 +
      horasExtraFestivoDiurna * valorHora * 2.0 +
      horasExtraFestivoNocturna * valorHora * 2.5
    );
  }

  // Desglose descriptivo
  const desgloseTexto: string[] = [];
  if (horasOrdinariasDiurnas > 0) desgloseTexto.push(`${horasOrdinariasDiurnas}h Ordinarias Diurnas`);
  if (horasRecargoNocturno > 0) desgloseTexto.push(`${horasRecargoNocturno}h Recargo Nocturno (+35%)`);
  if (horasExtraDiurna > 0) desgloseTexto.push(`${horasExtraDiurna}h Extra Diurna (HED +25%)`);
  if (horasExtraNocturna > 0) desgloseTexto.push(`${horasExtraNocturna}h Extra Nocturna (HEN +75%)`);
  if (horasDominicalOrdinaria > 0) desgloseTexto.push(`${horasDominicalOrdinaria}h Dominical Ordinaria (+75%)`);
  if (horasExtraDominicalDiurna > 0) desgloseTexto.push(`${horasExtraDominicalDiurna}h Extra Dominical Diurna (+100%)`);
  if (horasExtraDominicalNocturna > 0) desgloseTexto.push(`${horasExtraDominicalNocturna}h Extra Dominical Nocturna (+150%)`);
  if (horasFestivoOrdinaria > 0) desgloseTexto.push(`${horasFestivoOrdinaria}h Festivo Ordinaria (+75%)`);
  if (horasExtraFestivoDiurna > 0) desgloseTexto.push(`${horasExtraFestivoDiurna}h Extra Festivo Diurna (+100%)`);
  if (horasExtraFestivoNocturna > 0) desgloseTexto.push(`${horasExtraFestivoNocturna}h Extra Festivo Nocturna (+150%)`);
  if (horasFaltantes > 0) desgloseTexto.push(`⚠️ ${horasFaltantes}h Faltantes de Jornada`);

  return {
    horasTotalesEfectivas,
    horasBrutasEstancia,
    horasDescanso,
    horasFaltantes,
    horasOrdinariasDiurnas,
    horasRecargoNocturno,
    horasExtraDiurna,
    horasExtraNocturna,
    horasDominicalOrdinaria,
    horasExtraDominicalDiurna,
    horasExtraDominicalNocturna,
    horasFestivoOrdinaria,
    horasExtraFestivoDiurna,
    horasExtraFestivoNocturna,
    totalHorasOrdinarias,
    totalHorasExtras,
    totalHorasDominicalesYFestivas,
    fechaFin: fechaFinCalculada,
    cruzaMedianoche,
    esDomingo: esDomingoInicial,
    esFestivo: esFestivoInicial,
    esDominicalOFestivo: festivoInfoInicial.esDominicalOFestivo,
    nombreFestivo: festivoInfoInicial.nombreFestivo,
    esDescanso: false,
    valorEstimadoTotal: valorHora > 0 ? valorEstimadoTotal : undefined,
    desgloseTexto,
  };
}

// ============================================================
// VALOR DEL D�A (tarifas por hora vigentes)
// ============================================================
export const TARIFAS_HORA = {
  HO: 8338,          // Hora ordinaria diurna
  RN: 11256,         // Hora nocturna ordinaria (8338 + 35%)
  HED: 10422,        // Hora extra diurna (25%)
  HEN: 14591,        // Hora extra nocturna (75%)
  DOM_FEST: 15842,   // Hora ordinaria dominical/festiva diurna (90%)
  DOM_FEST_N: 18760, // Hora ordinaria dominical/festiva nocturna (125%)
  HED_DF: 17926,     // Hora extra diurna dominical/festiva (115%)
  HEN_DF: 22095,     // Hora extra nocturna dominical/festiva (165%)
};

type HorasValor = {
  horasTotalesEfectivas?: number; totalHorasExtras?: number;
  horasOrdinariasDiurnas?: number; horasRecargoNocturno?: number;
  horasExtraDiurna?: number; horasExtraNocturna?: number;
  horasDominicalOrdinaria?: number; horasFestivoOrdinaria?: number;
  horasExtraDominicalDiurna?: number; horasExtraDominicalNocturna?: number;
  horasExtraFestivoDiurna?: number; horasExtraFestivoNocturna?: number;
};

export function calcularValorDia(r: HorasValor) {
  const n = (v?: number) => Number(v) || 0;
  const T = TARIFAS_HORA;
  const ho = n(r.horasOrdinariasDiurnas);
  const df = n(r.horasDominicalOrdinaria) + n(r.horasFestivoOrdinaria);
  const rn = n(r.horasRecargoNocturno);
  const ordinariasTotales = Math.max(0, n(r.horasTotalesEfectivas) - n(r.totalHorasExtras));
  // RN en d�a h�bil = horas ordinarias que no son HO ni DOM/FEST
  const rnHabil = Math.min(rn, Math.max(0, ordinariasTotales - ho - df));
  // RN que se solapa con DOM/FEST (nocturna dominical/festiva)
  const rnDF = Math.min(df, Math.max(0, rn - rnHabil));

  const valorOrdinario =
    ho * T.HO + rnHabil * T.RN + (df - rnDF) * T.DOM_FEST + rnDF * T.DOM_FEST_N;
  const valorExtras =
    n(r.horasExtraDiurna) * T.HED + n(r.horasExtraNocturna) * T.HEN +
    (n(r.horasExtraDominicalDiurna) + n(r.horasExtraFestivoDiurna)) * T.HED_DF +
    (n(r.horasExtraDominicalNocturna) + n(r.horasExtraFestivoNocturna)) * T.HEN_DF;

  return {
    valorOrdinario: Math.round(valorOrdinario),
    valorExtras: Math.round(valorExtras),
    valorTotal: Math.round(valorOrdinario + valorExtras),
  };
}

export const formatCOP = (v: number) => '$' + Math.round(v || 0).toLocaleString('es-CO');
