/**
 * Renders the Official HDASE BINGO high-resolution luxury flyer (750 x 1150)
 * wrapping a QRCodeCanvas element. Shared by AdminHdaseQr and Inviter pages.
 */
export function renderHdaseLuxuryFlyer(
  qrCanvas: HTMLCanvasElement | null,
  botUsername = 'hdasebingo_bot'
): string | null {
  if (!qrCanvas) return null;

  try {
    const width = 750;
    const height = 1150;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // 1. Warm ivory luxury background gradient
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, '#ffffff');
    bgGrad.addColorStop(0.25, '#fdfcf9');
    bgGrad.addColorStop(0.65, '#faf5ea');
    bgGrad.addColorStop(1, '#f5edd9');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Radial ambient lighting in center
    const radial = ctx.createRadialGradient(width / 2, 450, 40, width / 2, 450, 560);
    radial.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    radial.addColorStop(1, 'rgba(245, 235, 215, 0)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, width, height);

    // 2. Double gold ornate border frame
    ctx.strokeStyle = '#c59b27';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(20, 20, width - 40, height - 40);

    ctx.strokeStyle = '#e6c86e';
    ctx.lineWidth = 1;
    ctx.strokeRect(26, 26, width - 52, height - 52);

    // Corner diamond ornaments
    const drawDiamond = (x: number, y: number, s: number) => {
      ctx.fillStyle = '#b8860b';
      ctx.beginPath();
      ctx.moveTo(x, y - s);
      ctx.lineTo(x + s, y);
      ctx.lineTo(x, y + s);
      ctx.lineTo(x - s, y);
      ctx.closePath();
      ctx.fill();
    };
    drawDiamond(26, 26, 4.5);
    drawDiamond(width - 26, 26, 4.5);
    drawDiamond(26, height - 26, 4.5);
    drawDiamond(width - 26, height - 26, 4.5);

    // Corner bracket accents
    const drawCornerBracket = (x: number, y: number, xDir: number, yDir: number) => {
      ctx.strokeStyle = '#c59b27';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + xDir * 18, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + yDir * 18);
      ctx.stroke();

      ctx.fillStyle = '#c59b27';
      ctx.beginPath();
      ctx.arc(x + xDir * 6, y + yDir * 6, 2, 0, Math.PI * 2);
      ctx.fill();
    };
    drawCornerBracket(36, 36, 1, 1);
    drawCornerBracket(width - 36, 36, -1, 1);
    drawCornerBracket(36, height - 36, 1, -1);
    drawCornerBracket(width - 36, height - 36, -1, -1);

    // 3. Top Royal Crown & Medallion Emblem
    const emblemY = 82;
    const emblemX = width / 2;

    // Gold Crown base
    ctx.fillStyle = '#d4af37';
    ctx.beginPath();
    ctx.roundRect(emblemX - 22, emblemY - 34, 44, 7, 2);
    ctx.fill();

    // Crown spikes (5 peaks)
    ctx.beginPath();
    ctx.moveTo(emblemX - 22, emblemY - 34);
    ctx.lineTo(emblemX - 25, emblemY - 52);
    ctx.lineTo(emblemX - 12, emblemY - 40);
    ctx.lineTo(emblemX, emblemY - 56);
    ctx.lineTo(emblemX + 12, emblemY - 40);
    ctx.lineTo(emblemX + 25, emblemY - 52);
    ctx.lineTo(emblemX + 22, emblemY - 34);
    ctx.closePath();
    ctx.fill();

    // Crown pearls
    ctx.fillStyle = '#fef08a';
    [-25, -12, 0, 12, 25].forEach((px, idx) => {
      const py = idx === 2 ? emblemY - 57 : (idx === 0 || idx === 4) ? emblemY - 53 : emblemY - 41;
      ctx.beginPath();
      ctx.arc(emblemX + px, py, 2.5, 0, Math.PI * 2);
      ctx.fill();
    });

    // Medallion Circle with HB Monogram
    ctx.fillStyle = '#171c26';
    ctx.beginPath();
    ctx.arc(emblemX, emblemY - 10, 24, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(emblemX, emblemY - 10, 20, 0, Math.PI * 2);
    ctx.stroke();

    // Monogram text HB (HDASE BINGO)
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 18px "Times New Roman", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HB', emblemX, emblemY - 9);
    ctx.textBaseline = 'alphabetic';

    // Symmetrical scrolls
    ctx.strokeStyle = '#c59b27';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(emblemX - 35, emblemY - 10);
    ctx.bezierCurveTo(emblemX - 55, emblemY - 24, emblemX - 70, emblemY + 2, emblemX - 90, emblemY - 6);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(emblemX + 35, emblemY - 10);
    ctx.bezierCurveTo(emblemX + 55, emblemY - 24, emblemX + 70, emblemY + 2, emblemX + 90, emblemY - 6);
    ctx.stroke();

    // 4. Main Title "HDASE BINGO"
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 42px "Times New Roman", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('HDASE BINGO', width / 2, 142);

    // 5. Subtitle "OFFICIAL HDASE BINGO" with divider lines
    ctx.fillStyle = '#8a6a1d';
    ctx.font = 'bold 12.5px sans-serif';
    const subText = 'OFFICIAL HDASE BINGO';
    ctx.fillText(subText, width / 2, 172);

    const subWidth = ctx.measureText(subText).width;
    const lineY = 168;
    const lineLen = 75;
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(width / 2 - subWidth / 2 - 12 - lineLen, lineY);
    ctx.lineTo(width / 2 - subWidth / 2 - 12, lineY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(width / 2 + subWidth / 2 + 12, lineY);
    ctx.lineTo(width / 2 + subWidth / 2 + 12 + lineLen, lineY);
    ctx.stroke();

    // 6. Bold "SCAN TO PLAY" with wheat/arrow wings
    const scanY = 224;
    ctx.fillStyle = '#17120a';
    ctx.font = '900 34px "Times New Roman", Georgia, sans-serif';
    ctx.fillText('SCAN TO PLAY', width / 2, scanY);

    const scanWidth = ctx.measureText('SCAN TO PLAY').width;
    const wingLeftX = width / 2 - scanWidth / 2 - 25;
    const wingRightX = width / 2 + scanWidth / 2 + 25;

    const drawWing = (cx: number, cy: number, isRight: boolean) => {
      ctx.fillStyle = '#c59b27';
      const dir = isRight ? 1 : -1;
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.ellipse(cx + dir * 10, cy + i * 8, 11, 4, (dir * (i * 25) * Math.PI) / 180, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(cx + dir * 26, cy);
      ctx.lineTo(cx + dir * 18, cy - 7);
      ctx.lineTo(cx + dir * 18, cy + 7);
      ctx.closePath();
      ctx.fill();
    };
    drawWing(wingLeftX, scanY - 11, false);
    drawWing(wingRightX, scanY - 11, true);

    // 7. Gold Ribbon Banner "SCAN THE QR CODE TO Play & Win Cash!"
    const ribbonW = 470;
    const ribbonH = 42;
    const ribbonX = (width - ribbonW) / 2;
    const ribbonY = 248;

    const ribGrad = ctx.createLinearGradient(ribbonX, ribbonY, ribbonX + ribbonW, ribbonY);
    ribGrad.addColorStop(0, '#ebd596');
    ribGrad.addColorStop(0.5, '#deb55b');
    ribGrad.addColorStop(1, '#ebd596');
    ctx.fillStyle = ribGrad;
    ctx.beginPath();
    ctx.roundRect(ribbonX, ribbonY, ribbonW, ribbonH, 21);
    ctx.fill();

    ctx.strokeStyle = '#a67718';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const midRibY = ribbonY + ribbonH / 2;
    ctx.font = 'bold 12.5px sans-serif';
    ctx.fillStyle = '#3a2707';
    const part1 = 'SCAN THE QR CODE TO ';
    const p1W = ctx.measureText(part1).width;

    ctx.font = 'italic bold 18.5px "Brush Script MT", "Great Vibes", "Lucida Calligraphy", cursive, serif';
    const part2 = 'Play & Win Cash!';
    const p2W = ctx.measureText(part2).width;

    const totalRibTextW = p1W + p2W;
    const startRibTextX = width / 2 - totalRibTextW / 2;

    ctx.font = 'bold 12.5px sans-serif';
    ctx.fillStyle = '#3a2707';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(part1, startRibTextX, midRibY);

    ctx.font = 'italic bold 18.5px "Brush Script MT", "Great Vibes", "Lucida Calligraphy", cursive, serif';
    ctx.fillStyle = '#831414';
    ctx.fillText(part2, startRibTextX + p1W, midRibY);
    ctx.textBaseline = 'alphabetic';

    // 8. Central White Card with Gold Border & QR Code
    const cardW = 530;
    const cardH = 530;
    const cardX = (width - cardW) / 2;
    const cardY = 308;
    const cardRadius = 32;

    ctx.shadowColor = 'rgba(120, 80, 20, 0.14)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardW, cardH, cardRadius);
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.strokeStyle = '#c59b27';
    ctx.lineWidth = 4.5;
    ctx.stroke();

    ctx.strokeStyle = '#fae596';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cardX + 4, cardY + 4, cardW - 8, cardH - 8, cardRadius - 4);
    ctx.stroke();

    // Draw QR Code
    const qrSize = 440;
    const qrX = cardX + (cardW - qrSize) / 2;
    const qrY = cardY + (cardH - qrSize) / 2;
    ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

    // Central HDASE BINGO Badge on QR Code
    const centerBadgeW = 120;
    const centerBadgeH = 52;
    const centerBadgeX = width / 2 - centerBadgeW / 2;
    const centerBadgeY = qrY + qrSize / 2 - centerBadgeH / 2;

    const badgeGrad = ctx.createLinearGradient(centerBadgeX, centerBadgeY, centerBadgeX + centerBadgeW, centerBadgeY + centerBadgeH);
    badgeGrad.addColorStop(0, '#f97316');
    badgeGrad.addColorStop(1, '#c2410c');
    ctx.fillStyle = badgeGrad;
    ctx.beginPath();
    ctx.roundRect(centerBadgeX, centerBadgeY, centerBadgeW, centerBadgeH, 14);
    ctx.fill();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 11px sans-serif';
    ctx.fillText('HDASE', width / 2, centerBadgeY + 19);
    ctx.font = '900 17px sans-serif';
    ctx.fillText('BINGO', width / 2, centerBadgeY + 40);

    // 9. Bottom Section: 4 feature icons + dividers
    const featY = 880;
    const feats = [
      { icon: '🏆', text: 'JACKPOT' },
      { icon: '⚡', text: 'INSTANT PAY' },
      { icon: '🎱', text: '75 BINGO' },
      { icon: '🛡️', text: 'VERIFIED' },
    ];

    const colW = (width - 120) / 4;
    feats.forEach((f, idx) => {
      const colX = 60 + idx * colW + colW / 2;

      ctx.font = '24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(f.icon, colX, featY);

      ctx.fillStyle = '#6b4f14';
      ctx.font = '900 10.5px sans-serif';
      ctx.fillText(f.text, colX, featY + 22);

      if (idx < 3) {
        const divX = 60 + (idx + 1) * colW;
        ctx.strokeStyle = '#d4af37';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(divX, featY - 14);
        ctx.lineTo(divX, featY + 24);
        ctx.stroke();
      }
    });

    // 10. Cursive Motto "Real Players • Good Luck • Big Wins"
    ctx.textAlign = 'center';
    ctx.fillStyle = '#221609';
    ctx.font = 'italic bold 23px "Brush Script MT", "Great Vibes", "Lucida Calligraphy", cursive, serif';
    ctx.fillText('Real Players  •  Good Luck  •  Big Wins', width / 2, 955);

    // 11. Official Bot Link Box
    const codeBoxW = 290;
    const codeBoxH = 38;
    const codeBoxX = (width - codeBoxW) / 2;
    const codeBoxY = 988;

    ctx.fillStyle = '#fbf6ea';
    ctx.beginPath();
    ctx.roundRect(codeBoxX, codeBoxY, codeBoxW, codeBoxH, 12);
    ctx.fill();

    ctx.strokeStyle = '#c59b27';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#664a10';
    ctx.font = 'bold 15.5px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(`@${botUsername}`, width / 2, codeBoxY + codeBoxH / 2);
    ctx.textBaseline = 'alphabetic';

    // 12. Footer
    ctx.fillStyle = '#9c8141';
    ctx.font = '600 11.5px sans-serif';
    ctx.fillText('Official Partner Network • Powered by HDASE BINGO', width / 2, 1058);

    return canvas.toDataURL('image/png');
  } catch (e) {
    console.error('Error generating HDASE QR flyer canvas:', e);
    return null;
  }
}
