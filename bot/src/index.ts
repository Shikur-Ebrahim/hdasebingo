import { Bot } from 'grammy';
import dotenv from 'dotenv';
dotenv.config();

import { startCommand } from './commands/start';
import { handleCallback } from './handlers/callback';
import { handleDepositAmount, handleDepositScreenshot, getDepositSession } from './handlers/deposit';
import { handleWorkerPendingCommand, syncMissedWorkerNotifications } from './handlers/workerPending';

async function main() {
  const bot = new Bot(process.env.BOT_TOKEN!);

  bot.command('start', startCommand);
  bot.command('play', startCommand);
  bot.command('pending', handleWorkerPendingCommand);
  bot.hears(/^(start|play|restart|\/play|\/restart|ጀመር|መጫወት)/i, startCommand);
  bot.on('callback_query:data', handleCallback);

  // Intercept text messages for deposit amount step
  bot.on('message:text', async (ctx, next) => {
    const session = getDepositSession(ctx.from!.id);
    if (session?.step === 'awaiting_amount') {
      await handleDepositAmount(ctx);
      return;
    }
    await next();
  });

  // Intercept photo messages for deposit screenshot step
  bot.on('message:photo', async (ctx, next) => {
    const session = getDepositSession(ctx.from!.id);
    if (session?.step === 'awaiting_screenshot') {
      await handleDepositScreenshot(ctx);
      return;
    }
    await next();
  });

  bot.catch((err) => {
    console.error(`Bot error for update ${err.ctx.update.update_id}:`, err.error);
  });

  // Configure permanent Chat Menu Button for Telegram Mini App (clean URL without hardcoded room, so existing users keep their previous room)
  const miniAppUrl = process.env.MINI_APP_URL || 'https://hdasebingo-44kc.vercel.app';
  try {
    await bot.api.setChatMenuButton({
      menu_button: {
        type: 'web_app',
        text: '🎮 PLAY BINGO',
        web_app: { url: miniAppUrl },
      },
    });
    console.log('✅ Chat menu button configured: 🎮 PLAY BINGO (Clean Mini App URL)');
  } catch (menuErr) {
    console.warn('Could not set chat menu button:', menuErr);
  }

  try {
    await bot.api.setMyCommands([
      { command: 'start', description: '🎮 Start Hdase Bingo & Open Mini App' },
      { command: 'play', description: '🎱 Play Bingo Now' },
      { command: 'pending', description: '📋 Worker: Show Pending Deposits & Withdrawals' },
    ]);
  } catch (cmdErr) {
    console.warn('Could not set bot commands:', cmdErr);
  }

  // Start automatic 15s catch-up poller so no deposit/withdrawal notification is ever missed in the Bot
  setTimeout(() => {
    syncMissedWorkerNotifications().catch(() => {});
  }, 5000);
  setInterval(() => {
    syncMissedWorkerNotifications().catch(() => {});
  }, 15000);

  await bot.start({ onStart: (info) => console.log(`🤖 @${info.username} is running!`) });
}

main().catch(console.error);
