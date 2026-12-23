import control from "./index.html";
import display from "./display.html";
import workspace from "./workspace.html";
import { startServer } from "./src/server/app";

const app = startServer({
  port: Number(process.env.PORT) || 3000,
  pages: {
    "/": control,
    "/display": display,
    "/ticket": workspace,
    "/records": workspace,
  },
  development: process.env.NODE_ENV !== "production",
});

console.log(`Control page:  ${app.server.url}`);
console.log(`Display page:  ${new URL("/display", app.server.url)}`);
