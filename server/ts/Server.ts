import express from 'express';
import path from 'path';
import enableWs from 'express-ws';
import { fileURLToPath } from 'url';
import type { WebSocket } from 'ws';

let wsApp: enableWs.Application;
export const Server = {
    clientNumber: 0,
    activeConnections: {} as { [clientId: number]: WebSocket },

    init() {
        let httpApp = express();
        const serverDirName = path.dirname(fileURLToPath(import.meta.url));
        let staticPath = path.join(serverDirName, '../../client');

        // For now, the website is entirely static
        // So allow any file to be served directly
        httpApp.use(express.static(staticPath));

        httpApp.get('/', (_req, res) => {
            res.sendFile(path.join(staticPath, 'index.html'));
        });

        httpApp.use(function (err: Error, _req: express.Request, _res: express.Response, _next: express.NextFunction) {
            console.error(err);
        });

        const httpPort = Number(process.env.PORT) || 80;
        httpApp.listen(httpPort, () => {
            console.info('HTTP app listening on port ' + httpPort);
        });

        wsApp = enableWs(express()).app;

        wsApp.listen(8020, () => {
            console.info('WebSocket app listening on port 8020');
        });
    },

    setOnConnection(callback: enableWs.WebsocketRequestHandler) {
        wsApp.ws('/', callback);
    }
}