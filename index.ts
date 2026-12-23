import control from "./index.html";
import display from "./display.html";
import workspace from "./workspace.html";
import { startServer, type App } from "./src/server/app";
import { createSqlGetter, resolveTimezone } from "./src/server/db";
import { createTicketRoutes } from "./src/server/ticketRoutes";

const getSql = createSqlGetter(process.env.DATABASE_URL);
const timezone = resolveTimezone(process.env.APP_TIMEZONE);

// The routes are built before the server exists, so the change callback
// reaches the app through this late-bound reference.
let app: App | undefined;

app = startServer({
  port: Number(process.env.PORT) || 3000,
  pages: {
    "/": control,
    "/display": display,
    "/ticket": workspace,
    "/records": workspace,
  },
  apiRoutes: createTicketRoutes({
    getSql,
    timezone,
    onChange: () => app?.publishTicketsChanged(),
  }),
  development: process.env.NODE_ENV !== "production",
});

console.log(`Control page:  ${app.server.url}`);
console.log(`Display page:  ${new URL("/display", app.server.url)}`);
