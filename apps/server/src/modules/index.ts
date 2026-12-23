// The list of modules the server loads. One folder per module; a module owns its routes, its logic and its tests.
import type { FastifyInstance } from 'fastify';
import settingsModule from './settings/index';
import filesModule from './files/index';
import crmModule from './crm/index';
import catalogueModule from './catalogue/index';
import departuresModule from './departures/index';
import packModule from './pack/index';
import busesModule from './buses/index';
import fieldModule from './field/index';
import bookingsModule from './bookings/index';
import roomingModule from './rooming/index';
import moneyModule from './money/index';
import financeModule from './finance/index';
import commissionsModule from './commissions/index';
import visaModule from './visa/index';
import qualityModule from './quality/index';
import dashboardModule from './dashboard/index';
import messagesModule from './messages/index';
import offlineModule from './offline/index';
import consoleModuleImpl from './console/index';
import osBridgeModuleImpl from './os-bridge/index';

export const modules: ((app: FastifyInstance) => Promise<void>)[] = [
  settingsModule,
  filesModule,
  crmModule,
  catalogueModule,
  departuresModule,
  packModule,
  busesModule,
  fieldModule,
  bookingsModule,
  roomingModule,
  moneyModule,
  financeModule,
  commissionsModule,
  visaModule,
  qualityModule,
  dashboardModule,
  messagesModule,
  offlineModule,
];

export const consoleModule = consoleModuleImpl;
export const osBridgeModule = osBridgeModuleImpl;
