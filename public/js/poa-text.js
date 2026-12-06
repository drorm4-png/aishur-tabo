/**
 * POA wording (single source of truth for the on-page preview and the PDF).
 * Approved legal text: legal-docs/site/poa-template.html (December 2026).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.POAText = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  var ATTORNEY = 'DML משרד עורכי דין, עו"ד דרור מנור, מספר רישיון 99355';

  function splitParcel(parcel, subParcel) {
    var p = String(parcel || '').trim();
    var s = String(subParcel || '').trim();
    if (!s && p.indexOf('/') > 0) {
      var parts = p.split('/');
      p = parts[0].trim();
      s = parts.slice(1).join('/').trim();
    }
    return { helka: p, tatHelka: s };
  }

  function build(d) {
    d = d || {};
    var dash = '______';
    var ph = splitParcel(d.parcel, d.subParcel);
    var committee = d.planningCommittee || 'הוועדה המקומית לתכנון ולבנייה שבתחומה מצוי הנכס';
    return {
      title: 'ייפוי כוח',
      subtitle: 'לפנייה לרשות המקומית ולוועדה המקומית לתכנון ולבנייה לשם קבלת אישורים לרשם המקרקעין',
      grantorHeading: 'אני/אנו הח"מ ("הממנה"):',
      grantorLines: [
        'שם מלא: ' + (d.ownerName || dash) + '    ת"ז / ח"פ: ' + (d.ownerId || dash),
        'כתובת: ' + (d.ownerAddress || dash) + '    טלפון: ' + (d.ownerPhone || dash)
      ].concat((d.additionalOwners || []).map(function (o) {
        return 'שם מלא: ' + o.name + '    ת"ז / ח"פ: ' + o.id;
      })),
      propertyHeading: 'בעל/י הזכויות בנכס ("הנכס"):',
      propertyLines: [
        'כתובת הנכס: ' + (d.propertyAddress || dash),
        'גוש: ' + (d.block || dash) + '    חלקה: ' + (ph.helka || dash) + '    תת חלקה: ' + (ph.tatHelka || dash),
        'הרשות המקומית: ' + (d.municipality || dash) + '    הוועדה המקומית: ' + committee
      ],
      sections: [
        { title: 'המינוי', items: [
          'הממנה ממנה בזה את ' + ATTORNEY + ', ואת עורכי הדין והעובדים במשרדו הפועלים מטעמו ("מיופה הכוח"), להיות מיופה כוחו לפעול בשמו לשם קבלת אישורים לרשם המקרקעין בקשר עם הנכס.'
        ] },
        { title: 'הפעולות שמיופה הכוח מוסמך לבצע', items: [
          'לפנות לרשות המקומית ולבקש אישור לפי סעיף 324 לפקודת העיריות [נוסח חדש], או לפי כל דין אחר החל על הרשות, לשם רישום עסקה בנכס בלשכת רישום המקרקעין.',
          'לפנות לוועדה המקומית לתכנון ולבנייה ולבקש אישור בדבר תשלום היטל השבחה או העדר חוב בגינו, לפי התוספת השלישית לחוק התכנון והבנייה, התשכ"ה-1965, ולקבל שומה ודרישת תשלום ככל שיוצאו.',
          'לקבל מידע ומסמכים על הנכס ועל החובות הרשומים בגינו, ובכלל זה ארנונה, מים, היטלים, אגרות והיטל השבחה, לעיין בהם ולקבל העתקים, לשם האמור.',
          'לחתום בשם הממנה על טופסי הבקשה הנדרשים לשם האמור, ולמסור לרשויות את פרטי הממנה והמסמכים שמסר.',
          'לפעול באתרים ובמערכות המקוונות של הרשויות לשם האמור.',
          'לקבל את האישורים, דרישות התשלום וההודעות מהרשויות ולהעבירם לממנה.'
        ] },
        { title: 'גבולות ההרשאה', items: [
          { text: 'ייפוי כוח זה אינו מסמיך את מיופה הכוח:', sub: [
            'לשלם בשם הממנה או לחייב אותו בהתחייבות כספית כלשהי.',
            'להגיש השגה, ערר, הסדר חוב או בקשה לפטור או להנחה.',
            'להעביר, למשכן או לשעבד זכות כלשהי בנכס, או לחתום על שטר עסקה.',
            'לייצג את הממנה בהליך משפטי או מעין שיפוטי.'
          ] }
        ] },
        { title: 'תוקף וביטול', items: [
          'ייפוי כוח זה בתוקף 12 חודשים מיום חתימתו.',
          'הממנה רשאי לבטל את ייפוי הכוח בכל עת, בהודעה בכתב למיופה הכוח. הביטול לא יפגע בפעולה שנעשתה לפני שההודעה התקבלה.'
        ] },
        { title: 'הצהרות הממנה', items: [
          'הממנה מצהיר כי הוא בעל הזכויות בנכס, או מוסמך כדין לפעול בשם בעל הזכויות, וכי הפרטים שמסר נכונים.',
          'הממנה מסכים כי חתימתו האלקטרונית על ייפוי כוח זה תהיה בעלת תוקף כחתימה בכתב יד, בהתאם לחוק חתימה אלקטרונית, התשס"א-2001, וכי העתק סרוק או מודפס של ייפוי הכוח יהיה כמקור.'
        ] }
      ],
      signatureNote: function (orderId, date, time, ip) {
        return 'נחתם באופן אלקטרוני באתר ishurtabu.co.il, הזמנה מספר ' + (orderId || dash) +
          ', ביום ' + (date || dash) + ' בשעה ' + (time || dash) + ', מכתובת IP ' + (ip || dash) + '.';
      }
    };
  }

  /** Flattens sections into numbered lines: [{num:'2.1', text, level}] */
  function numbered(sections) {
    var out = [];
    sections.forEach(function (s, i) {
      var n1 = String(i + 1);
      out.push({ num: n1 + '.', text: s.title, level: 0 });
      s.items.forEach(function (it, j) {
        var n2 = n1 + '.' + (j + 1);
        var txt = typeof it === 'string' ? it : it.text;
        out.push({ num: n2 + '.', text: txt, level: 1 });
        ((typeof it === 'string') ? [] : (it.sub || [])).forEach(function (sub, k) {
          out.push({ num: n2 + '.' + (k + 1) + '.', text: sub, level: 2 });
        });
      });
    });
    return out;
  }

  return { build: build, numbered: numbered, splitParcel: splitParcel };
}));
