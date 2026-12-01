import { DXFBuilder, type ConstructorElement } from './cad-engine';
import { DEFAULT_PARTS_DATASET } from './parts-library';

export type TermLang = 'ru' | 'en' | 'fr' | 'it';
export type TermCategory = 'molding' | 'order_part' | 'assembly';

export interface TermLocaleContent {
  name: string;
  aliases?: string[];
  description: string;
}

export interface BlueprintContextElement extends ConstructorElement {
  role: 'context' | 'focus';
}

export interface ArchitecturalTerm {
  id: string;
  category: TermCategory;
  datasetKey?: string;
  locales: Record<TermLang, TermLocaleContent>;
  blueprint: {
    startXParts: number;
    close: boolean;
    elements: BlueprintContextElement[];
    axisLine?: boolean;
    dimensionNote?: string;
  };
}

export interface CompiledBlueprintPreview {
  viewBox: string;
  contextPaths: string[];
  focusPaths: string[];
  closingPath: string;
  axisLine?: { x1: number; y1: number; x2: number; y2: number };
  focusPoints: Array<{ x: number; y: number }>;
  fillPath?: string;
}

export const TERM_UI_COPY: Record<
  TermLang,
  {
    pageTitle: string;
    pageSubtitle: string;
    backToDesigner: string;
    openDesignerCta: string;
    searchPlaceholder: string;
    clearSearch: string;
    resultsLabel: string;
    emptyTitle: string;
    emptyHint: string;
    resetFilters: string;
    allCategories: string;
    categories: Record<TermCategory, string>;
    inspectDiagram: string;
    closeModal: string;
    translationsHeading: string;
    cadCodeLabel: string;
    langLabels: Record<TermLang, string>;
  }
> = {
  ru: {
    pageTitle: 'Словарь архитектурных терминов',
    pageSubtitle:
      'Классические обломы, части ордеров и составные узлы с векторными фрагментами чертежей и терминологией на четырёх языках.',
    backToDesigner: 'Конструктор',
    openDesignerCta: 'Открыть конструктор',
    searchPlaceholder: 'Поиск по названию на русском, English, Français или Italiano...',
    clearSearch: 'Сбросить поиск',
    resultsLabel: 'Показано терминов',
    emptyTitle: 'Термины не найдены',
    emptyHint: 'Попробуйте изменить поисковый запрос или сбросить фильтр категорий.',
    resetFilters: 'Показать все термины',
    allCategories: 'Все разделы',
    categories: {
      molding: 'Обломы',
      order_part: 'Части ордера',
      assembly: 'Узлы и пропорции',
    },
    inspectDiagram: 'Увеличить чертёж',
    closeModal: 'Закрыть',
    translationsHeading: 'Соответствия на других языках',
    cadCodeLabel: 'Ключ в parts.json',
    langLabels: {
      ru: 'Русский',
      en: 'English',
      fr: 'Français',
      it: 'Italiano',
    },
  },
  en: {
    pageTitle: 'Architectural Terms Glossary',
    pageSubtitle:
      'Classical moldings, order components, and structural assemblies with vector blueprint fragments across four architectural languages.',
    backToDesigner: 'Designer',
    openDesignerCta: 'Open Designer',
    searchPlaceholder: 'Search terms in Russian, English, French, or Italian...',
    clearSearch: 'Clear search',
    resultsLabel: 'Terms shown',
    emptyTitle: 'No matching terms',
    emptyHint: 'Try a different keyword in any language or reset the category filter.',
    resetFilters: 'Show all terms',
    allCategories: 'All sections',
    categories: {
      molding: 'Moldings',
      order_part: 'Order Elements',
      assembly: 'Assemblies & Proportions',
    },
    inspectDiagram: 'Inspect blueprint',
    closeModal: 'Close',
    translationsHeading: 'Equivalents in other languages',
    cadCodeLabel: 'parts.json key',
    langLabels: {
      ru: 'Русский',
      en: 'English',
      fr: 'Français',
      it: 'Italiano',
    },
  },
  fr: {
    pageTitle: 'Glossaire des termes d’architecture',
    pageSubtitle:
      'Moulures classiques, éléments des ordres et ensembles constructifs avec fragments de tracé vectoriel en quatre langues.',
    backToDesigner: 'Constructeur',
    openDesignerCta: 'Ouvrir l’atelier',
    searchPlaceholder: 'Rechercher en russe, anglais, français ou italien...',
    clearSearch: 'Effacer',
    resultsLabel: 'Termes affichés',
    emptyTitle: 'Aucun terme trouvé',
    emptyHint: 'Modifiez votre recherche ou réinitialisez le filtre de catégorie.',
    resetFilters: 'Tout afficher',
    allCategories: 'Toutes les sections',
    categories: {
      molding: 'Moulures',
      order_part: 'Éléments d’ordre',
      assembly: 'Ensembles & proportions',
    },
    inspectDiagram: 'Agrandir le tracé',
    closeModal: 'Fermer',
    translationsHeading: 'Équivalents dans d’autres langues',
    cadCodeLabel: 'Clé parts.json',
    langLabels: {
      ru: 'Русский',
      en: 'English',
      fr: 'Français',
      it: 'Italiano',
    },
  },
  it: {
    pageTitle: 'Glossario dei termini architettonici',
    pageSubtitle:
      'Modanature classiche, parti degli ordini e nodi costruttivi con frammenti di disegno vettoriale in quattro lingue.',
    backToDesigner: 'Progettista',
    openDesignerCta: 'Apri progettista',
    searchPlaceholder: 'Cerca in russo, inglese, francese o italiano...',
    clearSearch: 'Cancella',
    resultsLabel: 'Termini mostrati',
    emptyTitle: 'Nessun termine trovato',
    emptyHint: 'Prova una parola chiave diversa in qualsiasi lingua o reimposta i filtri.',
    resetFilters: 'Mostra tutto',
    allCategories: 'Tutte le sezioni',
    categories: {
      molding: 'Modanature',
      order_part: 'Elementi dell’ordine',
      assembly: 'Insiemi e proporzioni',
    },
    inspectDiagram: 'Ingrandisci disegno',
    closeModal: 'Chiudi',
    translationsHeading: 'Corrispondenze nelle altre lingue',
    cadCodeLabel: 'Chiave parts.json',
    langLabels: {
      ru: 'Русский',
      en: 'English',
      fr: 'Français',
      it: 'Italiano',
    },
  },
};

export const ARCHITECTURAL_TERMS: ArchitecturalTerm[] = [
  {
    id: 'polochka',
    category: 'molding',
    datasetKey: 'polochka',
    locales: {
      ru: {
        name: 'Полочка (Листель)',
        aliases: ['Плинт', 'Пояс', 'Ремешок'],
        description:
          'Прямолинейный прямоугольный облом в виде узкого вертикального пояса или горизонтального уступа. Разделяет криволинейные профили и завершает карнизы.',
      },
      en: {
        name: 'Fillet (Listel)',
        aliases: ['Reglet', 'Band', 'Plinth'],
        description:
          'A narrow flat vertical band or horizontal step with square edges used to separate curved moldings and articulate transitions.',
      },
      fr: {
        name: 'Listel (Filet)',
        aliases: ['Réglet', 'Bandelette', 'Plinthe'],
        description:
          'Moulure plate à profil rectangulaire, étroite et droite, servant à séparer les moulures courbes et à marquer les ressauts.',
      },
      it: {
        name: 'Listello (Regoletto)',
        aliases: ['Gradino', 'Filetto', 'Plinto'],
        description:
          'Modanatura piana a sezione rettangolare, sottile e verticale, impiegata per separare le modanature curve e scandire i piani.',
      },
    },
    blueprint: {
      startXParts: 6,
      close: true,
      elements: [
        { id: 'c1', name: 'line', args: { width: -1.5, height: 0 }, role: 'context' },
        { id: 'c2', name: 'polochka', args: { length: 1.5 }, role: 'context' },
        { id: 'c3', name: 'line', args: { width: 1.5, height: 0 }, role: 'context' },
        { id: 'f1', name: 'polochka', args: { length: 1.8 }, role: 'focus' },
        { id: 'c4', name: 'line', args: { width: -1.2, height: 0 }, role: 'context' },
        { id: 'c5', name: 'polochka', args: { length: 1.8 }, role: 'context' },
      ],
    },
  },
  {
    id: 'val',
    category: 'molding',
    datasetKey: 'val',
    locales: {
      ru: {
        name: 'Вал (Торус)',
        aliases: ['Торус', 'Большой вал'],
        description:
          'Крупный выпуклый облом полукруглого профиля (высота равна удвоенному выступу). Традиционно применяется в основании базы колонны над плинтом.',
      },
      en: {
        name: 'Torus',
        aliases: ['Large Round', 'Tore'],
        description:
          'A bold convex semicircular molding whose height equals twice its projection, characteristically placed at the base of a classical column.',
      },
      fr: {
        name: 'Tore',
        aliases: ['Gros bâton', 'Boudin'],
        description:
          'Grosse moulure convexe de profil semi-circulaire dont la hauteur vaut deux fois la saillie, typique des bases de colonnes.',
      },
      it: {
        name: 'Toro',
        aliases: ['Bastone', 'Toro inferiore'],
        description:
          'Modanatura convessa a profilo semicircolare (altezza pari al doppio dell’aggetto), caratteristica della base della colonna sopra il plinto.',
      },
    },
    blueprint: {
      startXParts: 5.5,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 1 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: 0.4, height: 0 }, role: 'context' },
        { id: 'f1', name: 'val', args: { height: 4 }, role: 'focus' },
        { id: 'c3', name: 'line', args: { width: 1.5, height: 0 }, role: 'context' },
        { id: 'c4', name: 'polochka', args: { length: 1.8 }, role: 'context' },
      ],
    },
  },
  {
    id: 'valik',
    category: 'molding',
    datasetKey: 'valik',
    locales: {
      ru: {
        name: 'Валик (Астрагал)',
        aliases: ['Астрагал', 'Малый вал'],
        description:
          'Малый полукруглый выпуклый облом, обычно располагаемый в паре с полочкой под эхином капители или на границе фуста колонны.',
      },
      en: {
        name: 'Astragal (Bead)',
        aliases: ['Small Torus', 'Bead Molding'],
        description:
          'A small semicircular convex molding paired with a fillet to mark the transition between column shaft and capital.',
      },
      fr: {
        name: 'Astragale (Baguette)',
        aliases: ['Petit tore', 'Baguette'],
        description:
          'Petite moulure convexe en demi-cercle accompagnée d’un listel, marquant la jonction entre le fût de la colonne et le chapiteau.',
      },
      it: {
        name: 'Astragalo (Tondino)',
        aliases: ['Tondino', 'Cordone'],
        description:
          'Piccola modanatura convessa a semicerchio abbinata a un listello, posta tra il fusto della colonna e il capitello.',
      },
    },
    blueprint: {
      startXParts: 5,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 1.2 }, role: 'context' },
        { id: 'f1', name: 'valik', args: { height: 1.4 }, role: 'focus' },
        { id: 'c2', name: 'line', args: { width: -0.35, height: 0 }, role: 'context' },
        { id: 'c3', name: 'polochka', args: { length: 0.5 }, role: 'context' },
        { id: 'c4', name: 'vikruzhka_bottom', args: { height: 1.1 }, role: 'context' },
        { id: 'c5', name: 'polochka', args: { length: 1.5 }, role: 'context' },
      ],
    },
  },
  {
    id: 'vikruzhka_up',
    category: 'molding',
    datasetKey: 'vikruzhka_up',
    locales: {
      ru: {
        name: 'Выкружка верхняя',
        aliases: ['Каветто', 'Прямая выкружка'],
        description:
          'Вогнутый четвертьокружный облом, сужающийся к оси колонны сверху вниз. Смягчает переход от выступающей полки или венчающего пояса к вертикальной плоскости.',
      },
      en: {
        name: 'Cavetto (Upper Hollow)',
        aliases: ['Cove Molding', 'Hollow Quarter-Round'],
        description:
          'A concave quarter-circle molding receding inward from top to bottom, softening the transition beneath a projecting fillet or cornice.',
      },
      fr: {
        name: 'Cavet (Congé supérieur)',
        aliases: ['Gorge', 'Cavet droit'],
        description:
          'Moulure concave en quart de cercle rentrant vers l’axe de haut en bas, adoucissant le passage sous un listel ou un larmier.',
      },
      it: {
        name: 'Cavetto superiore',
        aliases: ['Guscio', 'Cavetto diritto'],
        description:
          'Modanatura concava a quarto di cerchio che rientra dall’alto verso il basso, raccordando un aggetto superiore al piano verticale.',
      },
    },
    blueprint: {
      startXParts: 7,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 1.1 }, role: 'context' },
        { id: 'f1', name: 'vikruzhka_up', args: { height: 2.2 }, role: 'focus' },
        { id: 'c2', name: 'polochka', args: { length: 2.6 }, role: 'context' },
      ],
    },
  },
  {
    id: 'vikruzhka_bottom',
    category: 'molding',
    datasetKey: 'vikruzhka_bottom',
    locales: {
      ru: {
        name: 'Выкружка нижняя (Апофига)',
        aliases: ['Апофига', 'Обратная выкружка'],
        description:
          'Вогнутый четвертной профиль, расширяющийся вправо сверху вниз. Служит плавным сопряжением вертикальной стенки с нижней базой или плинтом.',
      },
      en: {
        name: 'Apophyge (Lower Cavetto)',
        aliases: ['Reversed Cavetto', 'Scapeway'],
        description:
          'A concave quarter-round profile flaring outward from top to bottom to connect a vertical shaft or die smoothly to its base.',
      },
      fr: {
        name: 'Congé inférieur (Apophyge)',
        aliases: ['Cavet renversé', 'Nacelle inférieure'],
        description:
          'Profil concave en quart de cercle s’évasant vers le bas pour raccorder un fût vertical ou un dé à sa base.',
      },
      it: {
        name: 'Imoscapo (Cavetto inferiore)',
        aliases: ['Apofige', 'Guscio inferiore'],
        description:
          'Profilo concavo a quarto di cerchio che si allarga verso il basso, raccordando il fusto o il dado alla modanatura di base.',
      },
    },
    blueprint: {
      startXParts: 4.5,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 2.4 }, role: 'context' },
        { id: 'f1', name: 'vikruzhka_bottom', args: { height: 2.2 }, role: 'focus' },
        { id: 'c2', name: 'polochka', args: { length: 1.3 }, role: 'context' },
      ],
    },
  },
  {
    id: 'quarter_val_top',
    category: 'molding',
    datasetKey: 'quarter_val_top',
    locales: {
      ru: {
        name: 'Четвертной вал верхний (Оволо)',
        aliases: ['Оволо', 'Прямой четвертной вал'],
        description:
          'Выпуклый четвертьокружный облом, сужающийся к оси колонны сверху вниз. Несущий профиль эхина капителей и поддерживающих частей карниза.',
      },
      en: {
        name: 'Ovolo (Quarter-Round)',
        aliases: ['Echinus Profile', 'Convex Quarter-Round'],
        description:
          'A convex quarter-circle molding tapering inward downward, forming a strong load-bearing profile beneath abaci and coronas.',
      },
      fr: {
        name: 'Ove (Quart-de-rond)',
        aliases: ['Quart-de-rond droit', 'Échine'],
        description:
          'Moulure convexe en quart de cercle se rétrécissant vers le bas, profil porteur classique sous le tailloir ou le larmier.',
      },
      it: {
        name: 'Ovolo (Uovolo)',
        aliases: ['Quarto di cerchio convesso', 'Ovolo diritto'],
        description:
          'Modanatura convessa a quarto di cerchio rastremata verso il basso, tipico elemento portante sotto l’abaco o il gocciolatoio.',
      },
    },
    blueprint: {
      startXParts: 7,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 1.1 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: -0.4, height: 0 }, role: 'context' },
        { id: 'f1', name: 'quarter_val_top', args: { height: 2.2 }, role: 'focus' },
        { id: 'c3', name: 'polochka', args: { length: 2.2 }, role: 'context' },
      ],
    },
  },
  {
    id: 'quarter_val_bottom',
    category: 'molding',
    datasetKey: 'quarter_val_bottom',
    locales: {
      ru: {
        name: 'Четвертной вал нижний',
        aliases: ['Обратный четвертной вал'],
        description:
          'Выпуклая четвертная дуга, расширяющаяся вправо сверху вниз. Используется в базах, цоколях и нижних сопряжениях профилей.',
      },
      en: {
        name: 'Reversed Ovolo',
        aliases: ['Lower Quarter-Round', 'Inverted Ovolo'],
        description:
          'A convex quarter-circle arc expanding outward from top to bottom, used in plinths, bases, and lower transitions.',
      },
      fr: {
        name: 'Quart-de-rond renversé',
        aliases: ['Ove renversé'],
        description:
          'Arc convexe en quart de cercle s’élargissant vers le bas, utilisé dans les bases, les socles et les appuis.',
      },
      it: {
        name: 'Ovolo rovescio',
        aliases: ['Quarto di cerchio inferiore'],
        description:
          'Arco convesso a quarto di cerchio che si espande verso il basso, impiegato in basi e zoccolature.',
      },
    },
    blueprint: {
      startXParts: 4.5,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 2.2 }, role: 'context' },
        { id: 'f1', name: 'quarter_val_bottom', args: { height: 2.2 }, role: 'focus' },
        { id: 'c2', name: 'line', args: { width: 0.6, height: 0 }, role: 'context' },
        { id: 'c3', name: 'polochka', args: { length: 1.3 }, role: 'context' },
      ],
    },
  },
  {
    id: 'kabluchok',
    category: 'molding',
    datasetKey: 'kabluchok',
    locales: {
      ru: {
        name: 'Каблучок (прямой)',
        aliases: ['Обратный гусёк', 'Каблук'],
        description:
          'S-образный сложный облом из двух сопряжённых дуг по 60°: верхняя часть выпуклая, нижняя вогнутая. Обеспечивает плавный несущий переход под полкой.',
      },
      en: {
        name: 'Cyma Reversa (Ogee)',
        aliases: ['Reverse Cyma', 'Ogee'],
        description:
          'A compound S-curved molding convex above and concave below, built from two tangent 60° arcs to carry weight beneath a projecting fillet.',
      },
      fr: {
        name: 'Talon droit',
        aliases: ['Cymaise renversée', 'Talon'],
        description:
          'Moulure composée en S, convexe en partie supérieure et concave en partie inférieure, formée de deux arcs tangents de 60°.',
      },
      it: {
        name: 'Gola rovescia',
        aliases: ['Cimasa rovescia'],
        description:
          'Modanatura composta a S, convessa superiormente e concava inferiormente, costruita con due archi tangenti di 60° con funzione portante.',
      },
    },
    blueprint: {
      startXParts: 8.5,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 1.2 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: -0.4, height: 0 }, role: 'context' },
        { id: 'f1', name: 'kabluchok', args: { width: 3, height: 4 }, role: 'focus' },
        { id: 'c3', name: 'line', args: { width: -0.4, height: 0 }, role: 'context' },
        { id: 'c4', name: 'polochka', args: { length: 1.8 }, role: 'context' },
      ],
    },
  },
  {
    id: 'gusek',
    category: 'molding',
    datasetKey: 'gusek',
    locales: {
      ru: {
        name: 'Гусёк (прямой)',
        aliases: ['Сима', 'Кима'],
        description:
          'S-образный венчающий облом из двух сопряжённых дуг по 60°: верхняя часть вогнутая, нижняя выпуклая. Классическое завершение верхнего края карнизов.',
      },
      en: {
        name: 'Cyma Recta (Cymatium)',
        aliases: ['Simas', 'Crown Ogee'],
        description:
          'A compound S-shaped crowning molding concave at the top and convex at the bottom, forming the classic upper silhouette of cornices.',
      },
      fr: {
        name: 'Doucine droite (Cimaise)',
        aliases: ['Doucine', 'Cymaise'],
        description:
          'Moulure de couronnement en S, concave en haut et convexe en bas, constituant le profil terminal des corniches classiques.',
      },
      it: {
        name: 'Gola dritta (Cimasa)',
        aliases: ['Gola diritta', 'Sima'],
        description:
          'Modanatura di coronamento a S, concava in alto e convessa in basso, tipica della parte sommitale delle cornici classiche.',
      },
    },
    blueprint: {
      startXParts: 8.5,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 0.9 }, role: 'context' },
        { id: 'f1', name: 'gusek', args: { width: 3.2, height: 4 }, role: 'focus' },
        { id: 'c2', name: 'line', args: { width: -0.4, height: 0 }, role: 'context' },
        { id: 'c3', name: 'polochka', args: { length: 1.8 }, role: 'context' },
      ],
    },
  },
  {
    id: 'skocia',
    category: 'molding',
    datasetKey: 'skocia',
    locales: {
      ru: {
        name: 'Скоция (Трохил)',
        aliases: ['Трохил', 'Канавка'],
        description:
          'Глубокий С-образный вогнутый облом, построенный из двух сопряжённых дуг (R₁ = H/3 и R₂ = 2H/3). Создаёт глубокую световую тень между валами аттической базы.',
      },
      en: {
        name: 'Scotia (Trochilus)',
        aliases: ['Cavetto Compound', 'Base Hollow'],
        description:
          'A deep concave C-shaped molding composed of two tangent arcs (R₁ = H/3, R₂ = 2H/3) casting crisp shadow between the tori of an Attic base.',
      },
      fr: {
        name: 'Scotie (Nacelle)',
        aliases: ['Trochile', 'Gorge profonde'],
        description:
          'Moulure concave profonde tracée par deux arcs tangents (R₁ = H/3 et R₂ = 2H/3), créant une ombre marquée entre les tores d’une base.',
      },
      it: {
        name: 'Scozia (Trochilo)',
        aliases: ['Cavetto composto', 'Gola della base'],
        description:
          'Profonda modanatura concava tracciata con due archi raccordati (R₁ = H/3 e R₂ = 2H/3), posta tra i tori della base attica per accentuarne il chiaroscuro.',
      },
    },
    blueprint: {
      startXParts: 6.5,
      close: true,
      elements: [
        { id: 'c1', name: 'valik', args: { height: 1.2 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: -0.4, height: 0 }, role: 'context' },
        { id: 'c3', name: 'polochka', args: { length: 0.4 }, role: 'context' },
        { id: 'f1', name: 'skocia', args: { width: 0.6, height: 2.4 }, role: 'focus' },
        { id: 'c4', name: 'polochka', args: { length: 0.4 }, role: 'context' },
        { id: 'c5', name: 'line', args: { width: 0.8, height: 0 }, role: 'context' },
        { id: 'c6', name: 'val', args: { height: 2.2 }, role: 'context' },
      ],
    },
  },
  {
    id: 'corona',
    category: 'order_part',
    locales: {
      ru: {
        name: 'Слезник (Корона)',
        aliases: ['Корона карниза', 'Капельник'],
        description:
          'Сильно выступающая средняя плита карниза с поднутрением (капельником) снизу, отводящая дождевую воду от стены и дающая глубокую тень на фасаде.',
      },
      en: {
        name: 'Corona (Drip)',
        aliases: ['Dripstone', 'Geison'],
        description:
          'The strongly projecting middle member of a classical cornice, undercut beneath with a throat to shed rainwater clear of the wall.',
      },
      fr: {
        name: 'Larmier (Couronne)',
        aliases: ['Goutte-d’eau', 'Mouchette'],
        description:
          'Partie saillante médiane d’une corniche, évidée en dessous par un refouillement pour rejeter l’eau de pluie hors du nu du mur.',
      },
      it: {
        name: 'Gocciolatoio (Corona)',
        aliases: ['Sottocornice', 'Corona'],
        description:
          'Elemento fortemente aggettante della cornice con incavo inferiore (scanalatura), destinato a staccare lo stillicidio dell’acqua dalla parete.',
      },
    },
    blueprint: {
      startXParts: 9,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 0.8 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: 1.2, height: 0 }, role: 'context' },
        { id: 'f1', name: 'polochka', args: { length: 2.4 }, role: 'focus' },
        {
          id: 'f2',
          name: 'line',
          args: { width: -1.4, height: 0 },
          role: 'focus',
        },
        {
          id: 'f3',
          name: 'quart_arc',
          args: { width: -0.7, height: -0.7, quarter: 1, left: false },
          role: 'focus',
        },
        { id: 'f4', name: 'line', args: { width: -1.6, height: 0 }, role: 'focus' },
        { id: 'c3', name: 'quarter_val_top', args: { height: 1.6 }, role: 'context' },
        { id: 'c4', name: 'polochka', args: { length: 1.4 }, role: 'context' },
      ],
    },
  },
  {
    id: 'abacus',
    category: 'order_part',
    locales: {
      ru: {
        name: 'Абака',
        aliases: ['Абак', 'Верхняя плита капители'],
        description:
          'Верхняя квадратная в плане плита капители, непосредственно воспринимающая нагрузку архитрава. В тосканском и дорическом ордерах имеет прямой или профилированный край.',
      },
      en: {
        name: 'Abacus',
        aliases: ['Capital Slab'],
        description:
          'The uppermost flat slab of a column capital that receives the direct bearing load of the architrave above.',
      },
      fr: {
        name: 'Tailloir (Abaque)',
        aliases: ['Abaque'],
        description:
          'Tablette supérieure du chapiteau qui reçoit directement la charge de l’architrave.',
      },
      it: {
        name: 'Abaco',
        aliases: ['Lastra del capitello'],
        description:
          'Lastra superiore quadrata che corona il capitello e raccoglie direttamente il peso dell’architrave.',
      },
    },
    blueprint: {
      startXParts: 9,
      close: true,
      elements: [
        { id: 'f1', name: 'polochka', args: { length: 1 }, role: 'focus' },
        {
          id: 'f2',
          name: 'quart_arc',
          args: { width: 0.667, height: 1, quarter: 2, left: false },
          role: 'focus',
        },
        { id: 'f3', name: 'line', args: { width: -0.333, height: 0 }, role: 'focus' },
        { id: 'f4', name: 'polochka', args: { length: 2 }, role: 'focus' },
        { id: 'c1', name: 'line', args: { width: -0.75, height: 0 }, role: 'context' },
        {
          id: 'c2',
          name: 'quart_arc',
          args: { width: 2.25, height: 3, quarter: 4, left: true },
          role: 'context',
        },
        { id: 'c3', name: 'polochka', args: { length: 1 }, role: 'context' },
      ],
    },
  },
  {
    id: 'echinus',
    category: 'order_part',
    locales: {
      ru: {
        name: 'Эхин',
        aliases: ['Подушка капители'],
        description:
          'Выпуклая криволинейная часть капители (обычно в виде четвертного вала), расположенная между шейкой и абакой.',
      },
      en: {
        name: 'Echinus',
        aliases: ['Capital Cushion'],
        description:
          'The convex rounded molding of a capital—typically an ovolo profile—supporting the abacus above the necking.',
      },
      fr: {
        name: 'Échine',
        aliases: ['Ove du chapiteau'],
        description:
          'Partie convexe arrondie du chapiteau, généralement profilée en quart-de-rond, située entre le gorgerin et le tailloir.',
      },
      it: {
        name: 'Echino',
        aliases: ['Ovolo del capitello'],
        description:
          'Elemento convesso curvilineo del capitello, solitamente a profilo di ovolo, compreso tra il collarino e l’abaco.',
      },
    },
    blueprint: {
      startXParts: 9,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 2.2 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: -0.75, height: 0 }, role: 'context' },
        {
          id: 'f1',
          name: 'quart_arc',
          args: { width: 2.25, height: 3, quarter: 4, left: true },
          role: 'focus',
        },
        { id: 'c3', name: 'polochka', args: { length: 1 }, role: 'context' },
        { id: 'c4', name: 'line', args: { width: -1, height: 0 }, role: 'context' },
        { id: 'c5', name: 'polochka', args: { length: 2.5 }, role: 'context' },
      ],
    },
  },
  {
    id: 'necking',
    category: 'order_part',
    locales: {
      ru: {
        name: 'Шейка (Гипотрахелий)',
        aliases: ['Фриз капители', 'Кольцо шейки'],
        description:
          'Нижняя цилиндрическая зона капители между валиком (астрагалом) фуста и эхином, визуально завершающая ствол колонны.',
      },
      en: {
        name: 'Necking (Hypotrachelion)',
        aliases: ['Gorgerin', 'Collarino'],
        description:
          'The cylindrical lower band of a capital situated between the shaft astragal and the echinus above.',
      },
      fr: {
        name: 'Gorgerin (Hypotrachélion)',
        aliases: ['Collerin'],
        description:
          'Zone cylindrique inférieure du chapiteau comprise entre l’astragale du fût et l’échine.',
      },
      it: {
        name: 'Collarino (Ipotrachelion)',
        aliases: ['Gola del capitello'],
        description:
          'Fascia cilindrica inferiore del capitello compresa tra l’astragalo del fusto e l’echino.',
      },
    },
    blueprint: {
      startXParts: 8.5,
      close: true,
      elements: [
        {
          id: 'c1',
          name: 'quart_arc',
          args: { width: 2.25, height: 3, quarter: 4, left: true },
          role: 'context',
        },
        { id: 'c2', name: 'polochka', args: { length: 0.8 }, role: 'context' },
        { id: 'c3', name: 'line', args: { width: -0.9, height: 0 }, role: 'context' },
        { id: 'f1', name: 'polochka', args: { length: 3.6 }, role: 'focus' },
        { id: 'c4', name: 'valik', args: { height: 1.0 }, role: 'context' },
        { id: 'c5', name: 'line', args: { width: -0.25, height: 0 }, role: 'context' },
        { id: 'c6', name: 'polochka', args: { length: 1.2 }, role: 'context' },
      ],
    },
  },
  {
    id: 'architrave',
    category: 'order_part',
    datasetKey: 'tuskanskiy_arhitrav',
    locales: {
      ru: {
        name: 'Архитрав (Эпистиль)',
        aliases: ['Главная балка', 'Пояс антаблемента'],
        description:
          'Нижняя несущая балка антаблемента, опирающаяся на капители колонн. В классических ордерах состоит из одной или нескольких фасций и венчающей полки (тении).',
      },
      en: {
        name: 'Architrave (Epistyle)',
        aliases: ['Main Beam', 'Lintel'],
        description:
          'The lowest structural beam of the entablature spanning directly across the column capitals, topped by a taenia or molding.',
      },
      fr: {
        name: 'Architrave (Épistyle)',
        aliases: ['Poitrail'],
        description:
          'Partie inférieure de l’entablement formant la poutre maîtresse portée par les chapiteaux des colonnes.',
      },
      it: {
        name: 'Architrave (Epistilio)',
        aliases: ['Trave principale'],
        description:
          'Elemento orizzontale inferiore della trabeazione che poggia direttamente sui capitelli delle colonne e sostiene il fregio.',
      },
    },
    blueprint: {
      startXParts: 11,
      close: true,
      elements: [
        { id: 'c1', name: 'polochka', args: { length: 1.5 }, role: 'context' },
        { id: 'f1', name: 'tuskanskiy_arhitrav', args: { part: 'part' }, role: 'focus' },
        { id: 'c2', name: 'line', args: { width: -1, height: 0 }, role: 'context' },
        { id: 'c3', name: 'polochka', args: { length: 1.5 }, role: 'context' },
      ],
    },
  },
  {
    id: 'frieze',
    category: 'order_part',
    locales: {
      ru: {
        name: 'Фриз',
        aliases: ['Зофор', 'Средняя часть антаблемента'],
        description:
          'Средняя полоса антаблемента между архитравом и карнизом. В тосканском ордере гладкая, в дорическом — расчленена триглифами и метопами.',
      },
      en: {
        name: 'Frieze',
        aliases: ['Zophoros'],
        description:
          'The central horizontal band of an entablature positioned between the architrave below and the cornice above.',
      },
      fr: {
        name: 'Frise',
        aliases: ['Zophore'],
        description:
          'Bande médiane de l’entablement comprise entre l’architrave en bas et la corniche en haut.',
      },
      it: {
        name: 'Fregio',
        aliases: ['Zoforo'],
        description:
          'Fascia mediana della trabeazione compresa tra l’architrave sottostante e la cornice sovrastante.',
      },
    },
    blueprint: {
      startXParts: 11,
      close: true,
      elements: [
        { id: 'c1', name: 'line', args: { width: 3.5, height: 0 }, role: 'context' },
        { id: 'c2', name: 'polochka', args: { length: 1.5 }, role: 'context' },
        { id: 'c3', name: 'line', args: { width: -3.5, height: 0 }, role: 'context' },
        { id: 'f1', name: 'polochka', args: { length: 10 }, role: 'focus' },
        { id: 'c4', name: 'line', args: { width: 1.5, height: 0 }, role: 'context' },
        { id: 'c5', name: 'polochka', args: { length: 1.8 }, role: 'context' },
      ],
    },
  },
  {
    id: 'cornice',
    category: 'order_part',
    locales: {
      ru: {
        name: 'Карниз',
        aliases: ['Венчающий карниз'],
        description:
          'Верхний выступающий ярус антаблемента или пьедестала, включающий поддерживающие обломы, слезник и венчающий гусёк или четвертной вал.',
      },
      en: {
        name: 'Cornice',
        aliases: ['Crowning Cornice'],
        description:
          'The uppermost projecting tier of an entablature or pedestal, combining supporting moldings, a corona drip, and a crowning cyma.',
      },
      fr: {
        name: 'Corniche',
        aliases: ['Corniche de couronnement'],
        description:
          'Assise supérieure en saillie de l’entablement ou du piédestal, associant moulures de soutien, larmier et cimaise.',
      },
      it: {
        name: 'Cornice',
        aliases: ['Cornicione'],
        description:
          'Parte sommitale aggettante della trabeazione o del piedistallo, composta da modanature di sostegno, gocciolatoio e cimasa.',
      },
    },
    blueprint: {
      startXParts: 14,
      close: true,
      elements: [
        { id: 'f1', name: 'quarter_val_top', args: { height: 2 }, role: 'focus' },
        { id: 'f2', name: 'polochka', args: { length: 0.75 }, role: 'focus' },
        { id: 'f3', name: 'line', args: { width: -0.75, height: 0 }, role: 'focus' },
        { id: 'f4', name: 'polochka', args: { length: 2.5 }, role: 'focus' },
        { id: 'f5', name: 'line', args: { width: -2.2, height: 0 }, role: 'focus' },
        { id: 'f6', name: 'kabluchok', args: { width: 2.2, height: 3 }, role: 'focus' },
        { id: 'c1', name: 'polochka', args: { length: 3 }, role: 'context' },
      ],
    },
  },
  {
    id: 'capital',
    category: 'assembly',
    datasetKey: 'tuskanskiy_kapitel',
    locales: {
      ru: {
        name: 'Капитель',
        aliases: ['Глава колонны'],
        description:
          'Венчающая часть колонны, распределяющая нагрузку от антаблемента на ствол. Включает абаку, эхин, полочку и шейку с астрагалом.',
      },
      en: {
        name: 'Capital',
        aliases: ['Column Head'],
        description:
          'The crowning assembly of a column that mediates load from the entablature to the shaft, comprising abacus, echinus, fillet, and necking.',
      },
      fr: {
        name: 'Chapiteau',
        aliases: ['Couronnement de colonne'],
        description:
          'Couronnement de la colonne qui transmet les charges de l’entablement au fût, composé du tailloir, de l’échine et du gorgerin.',
      },
      it: {
        name: 'Capitello',
        aliases: ['Coronamento di colonna'],
        description:
          'Elemento sommitale della colonna che raccorda il fusto all’architrave, formato da abaco, echino, listello e collarino.',
      },
    },
    blueprint: {
      startXParts: 15,
      close: true,
      elements: [
        { id: 'f1', name: 'tuskanskiy_kapitel', args: { part: 'part' }, role: 'focus' },
        { id: 'c1', name: 'valik', args: { height: 1.2 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: -0.35, height: 0 }, role: 'context' },
        { id: 'c3', name: 'polochka', args: { length: 0.5 }, role: 'context' },
        { id: 'c4', name: 'vikruzhka_bottom', args: { height: 1 }, role: 'context' },
      ],
    },
  },
  {
    id: 'column_shaft',
    category: 'assembly',
    locales: {
      ru: {
        name: 'Стержень колонны (Энтазис)',
        aliases: ['Фуст', 'Ствол колонны', 'Энтазис'],
        description:
          'Несущий ствол колонны с цилиндрической нижней третью и плавным криволинейным утонением (энтазисом) в верхних двух третях высоты.',
      },
      en: {
        name: 'Column Shaft (Entasis)',
        aliases: ['Fust', 'Column Trunk'],
        description:
          'The vertical load-bearing trunk of a column featuring a cylindrical lower third and subtle convex taper (entasis) along the upper two-thirds.',
      },
      fr: {
        name: 'Fût (Entasis, Galbe)',
        aliases: ['Tronc de colonne', 'Galbe'],
        description:
          'Corps vertical de la colonne comportant un tiers inférieur cylindrique et un galbe convexe progressif (entasis) sur les deux tiers supérieurs.',
      },
      it: {
        name: 'Fusto (Entasi)',
        aliases: ['Scapo della colonna', 'Rastremazione'],
        description:
          'Corpo verticale della colonna con terzo inferiore cilindrico e leggero rigonfiamento rastremato (entasi) nei due terzi superiori.',
      },
    },
    blueprint: {
      startXParts: 9.5,
      close: true,
      axisLine: true,
      elements: [
        { id: 'c1', name: 'valik', args: { height: 1.2 }, role: 'context' },
        { id: 'c2', name: 'line', args: { width: -0.4, height: 0 }, role: 'context' },
        { id: 'c3', name: 'vikruzhka_bottom', args: { height: 1 }, role: 'context' },
        {
          id: 'f1',
          name: 'column',
          args: { top_radius: 9.5, base_radius: 12, height: 32, d: 24 },
          role: 'focus',
        },
        { id: 'c4', name: 'line', args: { width: 2.5, height: 0 }, role: 'context' },
        { id: 'c5', name: 'val', args: { height: 3.6 }, role: 'context' },
      ],
    },
  },
  {
    id: 'pedestal',
    category: 'assembly',
    datasetKey: 'tuskanskiy_pyedestal',
    locales: {
      ru: {
        name: 'Пьедестал',
        aliases: ['Постамент', 'Стул'],
        description:
          'Опорное основание под колонной из трёх частей: карниза пьедестала, вертикального тела (стула) и базы с плинтом.',
      },
      en: {
        name: 'Pedestal',
        aliases: ['Die and Dado', 'Plinth Assembly'],
        description:
          'The supporting substructure beneath a column base, articulated into three tiers: pedestal cornice, vertical die (dado), and base.',
      },
      fr: {
        name: 'Piédestal',
        aliases: ['Socle', 'Dé'],
        description:
          'Support placé sous la base de la colonne, composé de trois parties : corniche du piédestal, dé central et base.',
      },
      it: {
        name: 'Piedistallo',
        aliases: ['Basamento', 'Dado'],
        description:
          'Struttura di sostegno posta sotto la base della colonna, articolata in tre parti: cornice del piedistallo, dado e zoccolo.',
      },
    },
    blueprint: {
      startXParts: 20.5,
      close: true,
      elements: [
        {
          id: 'f1',
          name: 'tuskanskiy_pyedestal_karniz',
          args: { part: 'part' },
          role: 'focus',
        },
        { id: 'f2', name: 'line', args: { width: -0.5, height: 0 }, role: 'focus' },
        { id: 'f3', name: 'polochka', args: { length: 14 }, role: 'focus' },
        { id: 'f4', name: 'vikruzhka_bottom', args: { height: 2 }, role: 'focus' },
        {
          id: 'f5',
          name: 'tuskanskiy_pyedestal_baza',
          args: { part: 'part' },
          role: 'focus',
        },
      ],
    },
  },
  {
    id: 'module_part',
    category: 'assembly',
    locales: {
      ru: {
        name: 'Модуль и Парта',
        aliases: ['Модульная сетка', 'Пропорции Виньолы'],
        description:
          'Базовая мера ордерной системы: 1 модуль (половина нижнего диаметра колонны) делится на 12 парт в тосканском и дорическом ордерах или на 18 парт в ионическом, коринфском и сложном.',
      },
      en: {
        name: 'Module & Part',
        aliases: ['Modular Grid', 'Vignola Proportions'],
        description:
          'The proportional unit of the classical orders: 1 module (half the lower shaft diameter) subdivides into 12 parts in Tuscan/Doric or 18 parts in Ionic, Corinthian, and Composite orders.',
      },
      fr: {
        name: 'Module et Partie',
        aliases: ['Système modulaire', 'Proportions de Vignole'],
        description:
          'Unité proportionnelle des ordres classiques : 1 module (demi-diamètre inférieur du fût) vaut 12 parties en toscan/dorique ou 18 parties en ionique, corinthien et composite.',
      },
      it: {
        name: 'Modulo e Parte',
        aliases: ['Sistema modulare', 'Proporzioni del Vignola'],
        description:
          'Unità proporzionale degli ordini classici: 1 modulo (semidiametro inferiore del fusto) si divide in 12 parti nel toscano e dorico o in 18 nello ionico, corinzio e composito.',
      },
    },
    blueprint: {
      startXParts: 12,
      close: true,
      axisLine: true,
      dimensionNote: '1 m = 12 / 18 p.',
      elements: [
        { id: 'f1', name: 'polochka', args: { length: 1 }, role: 'focus' },
        { id: 'f2', name: 'line', args: { width: -1, height: 0 }, role: 'focus' },
        { id: 'f3', name: 'polochka', args: { length: 2 }, role: 'focus' },
        { id: 'f4', name: 'line', args: { width: -1, height: 0 }, role: 'focus' },
        { id: 'f5', name: 'polochka', args: { length: 9 }, role: 'focus' },
      ],
    },
  },
];

export function compileTermBlueprint(term: ArchitecturalTerm): CompiledBlueprintPreview {
  const builder = new DXFBuilder(DEFAULT_PARTS_DATASET);
  const compiled = builder.compileProfile(term.blueprint.elements, {
    partMm: 10,
    startXParts: term.blueprint.startXParts,
    close: term.blueprint.close,
  });

  const roleMap = new Map(term.blueprint.elements.map((el) => [el.id, el.role]));
  const contextPaths: string[] = [];
  const focusPaths: string[] = [];
  const focusPoints: Array<{ x: number; y: number }> = [];

  for (const item of compiled.items) {
    const role = roleMap.get(item.instanceId) ?? 'context';
    if (role === 'focus') {
      if (item.svgPath) focusPaths.push(item.svgPath);
      focusPoints.push({ x: item.start.x, y: -item.start.y });
      focusPoints.push({ x: item.end.x, y: -item.end.y });
    } else if (item.svgPath) {
      contextPaths.push(item.svgPath);
    }
  }

  // Deduplicate focus endpoints cleanly
  const dedupedPoints: Array<{ x: number; y: number }> = [];
  for (const pt of focusPoints) {
    const exists = dedupedPoints.some(
      (p) => Math.hypot(p.x - pt.x, p.y - pt.y) < 0.01
    );
    if (!exists) dedupedPoints.push(pt);
  }

  // Closed fill outline if close is enabled
  let fillPath: string | undefined;
  if (term.blueprint.close && compiled.allPrimitives.length > 0) {
    const segs = compiled.allPrimitives.map((p) => {
      // Strip leading "M x y " so consecutive primitives form a continuous closed subpath
      return p.svgPath.replace(/^M\s+[-0-9.]+\s+[-0-9.]+\s*/, '');
    });
    const first = compiled.allPrimitives[0].start;
    const last = compiled.endPoint;
    fillPath = `M ${first.x.toFixed(4)} ${(-first.y).toFixed(4)} ${segs.join(' ')} L 0 ${(-last.y).toFixed(4)} L 0 0 Z`;
  }

  // Compute tight, well-padded viewBox
  const minX = Math.min(0, compiled.minX);
  const maxX = Math.max(compiled.maxX, term.blueprint.startXParts * 10);
  const minY = 0;
  const maxY = Math.max(10, compiled.totalHeight);
  const width = Math.max(20, maxX - minX);
  const height = Math.max(20, maxY - minY);
  const padX = Math.max(14, width * 0.24);
  const padY = Math.max(12, height * 0.2);

  return {
    viewBox: `${(minX - padX).toFixed(2)} ${(minY - padY).toFixed(2)} ${(width + padX * 2).toFixed(2)} ${(height + padY * 2).toFixed(2)}`,
    contextPaths,
    focusPaths,
    closingPath: compiled.closedSegmentsSvgPath,
    axisLine: term.blueprint.axisLine
      ? {
          x1: compiled.axisLine.start.x,
          y1: -compiled.axisLine.start.y,
          x2: compiled.axisLine.end.x,
          y2: -compiled.axisLine.end.y,
        }
      : undefined,
    focusPoints: dedupedPoints,
    fillPath,
  };
}

export function normalizeTermSearch(text: string): string {
  return text.trim().toLowerCase().replace(/ё/g, 'е');
}

export function termMatchesQuery(term: ArchitecturalTerm, query: string): boolean {
  const q = normalizeTermSearch(query);
  if (!q) return true;

  if (term.datasetKey && normalizeTermSearch(term.datasetKey).includes(q)) {
    return true;
  }

  for (const lang of ['ru', 'en', 'fr', 'it'] as TermLang[]) {
    const loc = term.locales[lang];
    if (normalizeTermSearch(loc.name).includes(q)) return true;
    if (loc.aliases?.some((alias) => normalizeTermSearch(alias).includes(q))) {
      return true;
    }
  }

  return false;
}

const DATASET_KEY_TO_TERM = new Map<string, ArchitecturalTerm>();
for (const term of ARCHITECTURAL_TERMS) {
  if (term.datasetKey) {
    DATASET_KEY_TO_TERM.set(term.datasetKey, term);
  }
}

const EXTRA_ELEMENT_TO_TERM_ID: Record<string, string> = {
  column: 'column_shaft',
  tuskanskiy_pyedestal_karniz: 'cornice',
};

export function findGlossaryTermForElement(
  elementName: string,
  elementLabel?: string,
  semanticTermId?: string
): ArchitecturalTerm | undefined {
  if (semanticTermId) {
    const byTermId = ARCHITECTURAL_TERMS.find((t) => t.id === semanticTermId);
    if (byTermId) return byTermId;
  }

  const byKey = DATASET_KEY_TO_TERM.get(elementName);
  if (byKey) return byKey;

  const extraId = EXTRA_ELEMENT_TO_TERM_ID[elementName];
  if (extraId) {
    const found = ARCHITECTURAL_TERMS.find((t) => t.id === extraId);
    if (found) return found;
  }

  if (elementLabel) {
    const normLabel = normalizeTermSearch(
      elementLabel.replace(/\s*\([^)]*\)\s*/g, ' ').trim()
    );
    if (normLabel) {
      for (const term of ARCHITECTURAL_TERMS) {
        const ruFull = normalizeTermSearch(term.locales.ru.name);
        const ruBase = normalizeTermSearch(
          term.locales.ru.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim()
        );
        if (normLabel === ruFull || normLabel === ruBase) {
          return term;
        }
        if (
          term.locales.ru.aliases?.some(
            (alias) => normalizeTermSearch(alias) === normLabel
          )
        ) {
          return term;
        }
      }
    }
  }

  return undefined;
}

