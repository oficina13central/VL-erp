export const escapeHtml = (unsafe: string | number | null | undefined): string => {
  if (unsafe === null || unsafe === undefined) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

export const printHTML = (html: string) => {
  const oldContainer = document.getElementById('print-container');
  if (oldContainer) oldContainer.remove();
  const oldStyle = document.getElementById('print-style');
  if (oldStyle) oldStyle.remove();

  const printWindow = window.open('', '_blank', 'width=400,height=600');

  if (!printWindow) {
    alert("El navegador bloqueó la impresión. Por favor, permite las ventanas emergentes (pop-ups) para este sitio.");
    return;
  }

  const cleanHtml = html.replace(/#print-container /g, '');

  printWindow.document.open();
  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Impresión de Ticket</title>
        <style>
          @page {
            margin: 0;
            size: 80mm auto;
          }
          body {
            margin: 0;
            padding: 0;
            background: white;
            color: #000000 !important;
            font-family: Arial, sans-serif !important;
            font-weight: 700 !important;
            font-size: 16px !important;
            width: 80mm;
          }
          .thermal-ticket-wrapper * {
            font-family: Arial, sans-serif !important;
            font-weight: 700 !important;
            color: #000000 !important;
          }
          .thermal-ticket-wrapper {
            width: 80mm;
            box-sizing: border-box;
            padding: 2mm;
          }
          img, table { max-width: 100%; }
        </style>
      </head>
      <body>
        <div class="thermal-ticket-wrapper">
          ${cleanHtml}
        </div>
        <script>
          window.onload = function() {
            setTimeout(function() {
              window.focus();
              window.print();
              setTimeout(function() {
                window.close();
              }, 500);
            }, 250);
          };
        </script>
      </body>
    </html>
  `);
  printWindow.document.close();
};
