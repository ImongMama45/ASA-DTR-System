// No heavy libraries needed, we rely on the native browser print engine.
/**
 * Invokes the native browser print engine (Save as PDF) for instant, perfect vector generation.
 * @param {Object} batch - The batch data object (used for naming)
 * @param {number|null} singleIndex - If provided, only exports the employee at this index
 */
export async function exportToPdfDirect(batch, singleIndex = null) {
  const blocks = Array.from(document.querySelectorAll('.review-emp-block'));
  if (blocks.length === 0) return;

  // If a single index is requested, temporarily hide all other employee blocks
  if (singleIndex !== null) {
    blocks.forEach((block, i) => {
      if (i !== singleIndex) {
        block.classList.add('no-print');
      }
    });
  }

  // Small timeout to allow the browser to apply the no-print class
  await new Promise(r => setTimeout(r, 50));

  // Trigger native print dialog which uses our bulletproof @media print CSS
  window.print();

  // Restore visibility if we hid anything
  if (singleIndex !== null) {
    blocks.forEach((block) => {
      block.classList.remove('no-print');
    });
  }
}
