import { useId, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Icon } from '../../Design';
import './card-fan-carousel.css';

export type CardItem = { alt: string; linkUrl?: string } & (
  { imgUrl: string } | { id: string; content: ReactNode }
);

const maxVisible = 7;
const offsets = [-30, -22, -11, 0, 11, 22, 30];

export default function CardFanCarousel({ cards, label = 'Galeria de gastronomia' }: { cards: CardItem[]; label?: string }) {
  const stageId = useId();
  const [position, setPosition] = useState(0);
  const count = cards.length;
  const canNavigate = count > 1;
  const center = count ? position % count : 0;
  const visibleCount = Math.min(maxVisible, count);
  const firstOffset = -Math.floor((visibleCount - 1) / 2);

  if (!count) return null;

  const move = (direction: number) => {
    setPosition(previous => (previous + direction + count) % count);
  };

  return (
    <section className="card-fan" aria-label={label} aria-roledescription="carrossel">
      <div className="card-fan-stage" id={stageId}>
        {Array.from({ length: visibleCount }, (_, slot) => {
          const offset = firstOffset + slot;
          const index = (center + offset + count) % count;
          const card = cards[index];
          const image = 'imgUrl' in card
            ? <img src={card.imgUrl} alt={card.alt} width="420" height="560" decoding="async" />
            : card.content;
          const distance = Math.abs(offset);
          const style = {
            '--fan-x': `${offsets[offset + 3]}cqw`,
            '--fan-y': `${distance * distance * 0.65}cqw`,
            '--fan-rotation': `${offset * 7}deg`,
            '--fan-scale': 1 - distance * 0.07,
            zIndex: maxVisible - distance,
          } as CSSProperties;

          return (
            <div className="card-fan-card" key={'imgUrl' in card?card.imgUrl:card.id} style={style} aria-hidden={offset !== 0}>
              {card.linkUrl ? (
                <a className="card-fan-image" href={card.linkUrl} tabIndex={offset === 0 ? undefined : -1}>
                  {image}
                </a>
              ) : (
                <div className="card-fan-image">{image}</div>
              )}
            </div>
          );
        })}
      </div>
      {canNavigate && (
        <div className="card-fan-controls" onKeyDown={event => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault();
            move(event.key === 'ArrowLeft' ? -1 : 1);
          }
        }}>
          <button type="button" aria-label="Imagem anterior" aria-controls={stageId} onClick={() => move(-1)}><Icon name="chevron" size={18} /></button>
          <span aria-live="polite" aria-atomic="true">
            <span className="card-fan-visually-hidden">{cards[center].alt} · </span>{center + 1} / {count}
          </span>
          <button type="button" aria-label="Próxima imagem" aria-controls={stageId} onClick={() => move(1)}><Icon name="chevron" size={18} /></button>
        </div>
      )}
    </section>
  );
}
