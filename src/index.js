/**
 * GhostFlix Hybrid Playback & Stream Interceptor Laboratory Bootstrap
 * Standalone Server on Port 3004
 */
const { createApiServer } = require('./server/api');
const browserController = require('./browser/controller');
const logger = require('./utils/logger');

const PORT = process.env.PORT || 3004;

async function main() {
    logger.info('Starting GhostFlix Multi-Server Hybrid Laboratory...');
    const app = createApiServer();

    const server = app.listen(PORT, () => {
        logger.success(`GhostFlix Laboratory ready at http://localhost:${PORT}`);
        logger.info('Supported Engines: GhostFlix (ghostflix.st) / VidBolt (Orion, Dracula, Luna, Quantum, Vega, Callisto)');
    });

    const shutdown = async () => {
        logger.info('Shutting down GhostFlix Laboratory...');
        await browserController.close();
        server.close(() => process.exit(0));
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

main().catch((err) => {
    logger.error(`Fatal startup error: ${err.message}`);
    process.exit(1);
});
