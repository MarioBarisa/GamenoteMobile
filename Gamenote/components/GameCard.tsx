import {useLocalPoster} from "@/hooks/useLocalScreenshots";
import {useGamePresentation} from "@/context/localMode";
import {Image} from "expo-image";
import {Alert, View, Text, StyleSheet, Pressable} from 'react-native'
import { colors } from '@/constants/theme'
import { useTheme } from '@/context/theme'
import {SymbolView} from "expo-symbols";
import {router} from "expo-router";
import {Game} from "@/common/Game"
import {STATUS_CONFIG} from "@/common/StatusCommons";
import {achievementPercent, progressColor} from "@/common/ProgressSources";
import * as Haptics from 'expo-haptics';
import {useTranslation} from "react-i18next";
import {memo, useRef, useState} from "react";
import type {ViewInstance} from "react-native";
import GameContextMenu, {MenuAnchor} from "@/components/GameContextMenu";
import TCGFoilOverlay from "@/components/TCGFoilOverlay";
import {useTCGFoil} from "@/hooks/useTCGFoil";
import {useGameStatus} from "@/hooks/useGameStatus";
import {formatPlaytime} from "@/utils/format";
import {validRating} from "@/utils/gameLibrary";

interface Props {
  game: Game
  tab: "home" | "favorites" | "search"
  width: number
  onDelete?: (gameId: string) => void | Promise<void>
}

export default memo(function GameCard({ game, tab, width, onDelete }: Props) {
  const {t: tr, i18n} = useTranslation();
  const { theme } = useTheme()
  const t = colors[theme]
    const isLargeScreen = width >= 368;
    const cardRef = useRef<ViewInstance>(null);
    const [menuAnchor, setMenuAnchor] = useState<MenuAnchor | null>(null);
    const [menuVisible, setMenuVisible] = useState(false);
  const {changeStatus, busy: statusBusy} = useGameStatus(game);

  const handlePress = () => {
      router.push({
          pathname: `/${tab}/details`,
          params: {game: JSON.stringify(game)},
      })
  }

  const handleEdit = () => {
    router.push({
      pathname: '/(modals)/modalEdit',
      params: {game: JSON.stringify(game)},
    })
  }

  const handleDelete = () => {
    Alert.alert(tr('gameCard.deleteTitle'), tr('gameCard.deleteMessage', {title: game.title}), [
      {text: tr('common.cancel'), style: 'cancel'},
      {
        text: tr('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await onDelete?.(game.db_id ?? game.game_id)
          } catch {
            // Poruka o neuspjelom brisanju
            Alert.alert(tr('gameCard.deleteErrorTitle'), tr('gameCard.deleteErrorMessage'))
          }
        },
      },
    ])
  }

  const handleContextMenu = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    // Izmjeri karticu za podignuti pregled
    cardRef.current?.measureInWindow((x, y, width, height) => {
      setMenuAnchor({x, y, width, height})
      setMenuVisible(true)
    })
  }

  const {isLocal, imageUrl, platformStyle, trackers} = useGamePresentation();
  const platform = platformStyle(game.platform);
  const imageUri = useLocalPoster(isLocal ? game : null) || imageUrl(game.image_url) || imageUrl(game.background_image);

  const pct = achievementPercent(game.progress_value, game.progress_total);
  const foilVariant = useTCGFoil(game.rating, pct);
  const prColor = trackers?.find(item => item.key === game.progress_mode)?.color ?? progressColor(game.progress_value, game.progress_total);
  // ima pravi progres iznad nule
  const hasProgress = typeof game.progress_value === 'number' && typeof game.progress_total === 'number' && game.progress_total > 0 && game.progress_value > 0;

  return (
      <>
      <Pressable ref={cardRef} onPress={handlePress} onLongPress={handleContextMenu} accessibilityLabel={tr('gameCard.openA11y', {title: game.title})} style={({pressed})=>[{opacity: pressed ? 0.8 : 1}]}>
            <View style={[
              styles.card,
              {
                backgroundColor: t.card,
                borderColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA',
              },
            ]}>

              {/* cover slika igre */}
              <View style={styles.imageContainer}>
                {imageUri ? (
                  <Image
                  source={{ uri: imageUri }}
                  recyclingKey={imageUri}
                  style={styles.image}
                  contentFit="cover"
                  cachePolicy={isLocal ? "memory" : "memory-disk"}
                  transition={{duration: 200, effect: "cross-dissolve"}}
                />
                ) : (
                  <View style={[styles.imagePlaceholder, { backgroundColor: t.background }]}>
                    <Text style={{ color: t.secondaryText, fontSize: isLargeScreen ? 15 : 13 }}>{tr('common.noImage')}</Text>
                  </View>
                )}
                {foilVariant && <TCGFoilOverlay variant={foilVariant} surface="cover" />}
              </View>

              {/* body igre */}
              <View style={[styles.cardBody, {padding: isLargeScreen ? 10 : 8}]}>
                <Text style={[styles.title, { color: t.text, fontSize: isLargeScreen ? 18 : 16 }]} numberOfLines={2}>
                  {game.title}
                </Text>

                    {/* stanje igre i ocjena */}
                    <View style={styles.infoRow}>
                        {game.status && STATUS_CONFIG[game.status] ? (
                            <View style={[
                                styles.badge,
                                {backgroundColor: STATUS_CONFIG[game.status].bg, marginRight: 8}
                            ]}>
                                <Text style={[styles.badgeText, {color: STATUS_CONFIG[game.status].text, fontSize: isLargeScreen ? 13 : 11}]}>
                                    {STATUS_CONFIG[game.status].label}
                                </Text>
                            </View>
                        ) : null}


                        {validRating(game.rating) ? (
                            <View style={styles.ratingRow} accessible accessibilityLabel={tr('editGame.ratingValue', {rating: game.rating})}>
                                {[1,2,3,4,5].map(star => (
                                    <SymbolView
                                        accessible={false}
                                        key={star}
                                        name={star <= game.rating! ? 'star.fill' : 'star'}
                                    size={isLargeScreen ? 16 : 14}
                                    tintColor={star<=game.rating! ? '#FF9F0A' : t.secondaryText}
                                    style={{marginRight: 2}}/>
                                ))}
                            </View>
                        ) : null}
                    </View>


                  {/*Platforma i vrijeme igranja*/}
                  <View style={styles.infoRow}>
                        {platform ? (
                            <View style={[
                                styles.badge,
                                {
                                  marginRight: 8,
                                  backgroundColor: theme === 'dark' ? '#2C2C2E' : '#F2F2F7',
                                }
                            ]}>
                                <Text style={[styles.badgePlaytime, {color: platform.text, fontSize: isLargeScreen ? 13 : 11}]}>
                                    {typeof game.play_time === 'number'
                                      ? tr('gameCard.playtimeOnPlatform', {hours: formatPlaytime(game.play_time, i18n.language), platform: platform.label})
                                      : tr('gameCard.onPlatform', {platform: platform.label})}
                                </Text>
                            </View>
                        ) : null}
                  </View>

                    {/*Progress bar*/}
                    <View style={styles.progressSection}>
                        <View style={[styles.progressTrack, {backgroundColor: theme === 'dark' ? '#2C2C2E' : '#E5E5EA' }]}>
                            {hasProgress ? (
                                <View style={[styles.progressFill, { width: `${pct}%`, backgroundColor: prColor }]} />
                            ) : (
                                // pruge za nulti progres
                                <View style={styles.stripedRow}>
                                    {Array.from({length: 20}).map((_, i) => (
                                        <View key={i} style={[styles.stripe, {backgroundColor: t.secondaryText}]} />
                                    ))}
                                </View>
                            )}
                        </View>
                        <View style={styles.progressLabels}>
                            {hasProgress ? (
                                <Text style={[styles.progressLabel, {color: t.text, fontSize: isLargeScreen ? 12 : 10}]}>
                                    {Math.min(game.progress_value!, game.progress_total!)}/{game.progress_total}
                                </Text>
                            ) : (
                                <Text style={[styles.progressLabel, {color: t.secondaryText, fontSize: isLargeScreen ? 12 : 10}]}>
                                    {tr('gameDetails.noProgress')}
                                </Text>
                            )}
                            {hasProgress ? (
                                <Text style={[styles.progressPercent, {color: t.secondaryText, fontSize: isLargeScreen ? 12 : 10}]}>
                                    {pct}%
                                </Text>
                            ) : (
                                <Text style={[styles.progressPercent, {color: t.secondaryText, fontSize: isLargeScreen ? 12 : 10}]}>
                                </Text>
                            )}
                        </View>
                    </View>
              </View>
              {foilVariant && <TCGFoilOverlay variant={foilVariant} surface="card" />}
            </View>
      </Pressable>
      {menuAnchor && <GameContextMenu
          imageUri={imageUri}
          anchor={menuAnchor}
          visible={menuVisible}
          onClose={() => setMenuVisible(false)}
          onDismiss={() => setMenuAnchor(null)}
          onEdit={handleEdit}
          onDelete={handleDelete}
          currentStatus={game.status}
          onStatus={changeStatus}
          statusBusy={statusBusy}
      />}
      </>
  )
});

const styles = StyleSheet.create({
    card: {
        isolation: "isolate",
        borderRadius: 10,
        overflow: 'hidden',
        marginBottom: 12,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: '#000',
        shadowOpacity: 0.08,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
        elevation: 2,
    },
    imageContainer: {
        isolation: "isolate",
        overflow: "hidden",
        position: 'relative',
        width: '100%',
        aspectRatio: 3 / 4, // stari aspect ratio  aspectRatio: 16 / 9,
    },
    image: {
        width: '100%',
        height: '100%',
    },
    imagePlaceholder: {
        width: '100%',
        height: '100%',
        justifyContent: 'center',
        alignItems: 'center',
    },
    cardBody: {
        padding: 8,
    },
    title: {
        fontSize: 16,
        fontWeight: '700',
        paddingHorizontal: 10,
        paddingTop: 6,
        paddingBottom: 4,
    },
    infoRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      paddingHorizontal: 10,
      padding: 4,
      marginBottom: 5,
    },
    badge: {
      paddingHorizontal: 7,
      paddingVertical: 2,
      borderRadius: 16,
    },
    badgeText: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.1,
    },
     badgePlaytime: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.1,
    },
    ratingRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    ratingText: {
      fontSize: 12,
      marginLeft: 4,
    },
    progressSection: {
        marginTop: 4 },
    progressTrack: {
      height: 4,
      borderRadius: 3,
      overflow: 'hidden',
      marginBottom: 4,
      marginLeft: 10,
      marginRight: 10,
    },
    progressFill: {
      height: '100%',
      borderRadius: 2,
    },
    stripedRow: {
      flex: 1,
      width: '100%',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 4,
      height: '100%',
      opacity: 0.5,
    },
    stripe: {
      flex: 1,
      height: '100%',
      transform: [{skewX: '-20deg'}],
      borderRadius: 1,
    },
    progressLabels: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    progressLabel: {
        fontSize: 10,
        fontWeight: '600',
        marginLeft: 10,
    },
    progressPercent: {
        fontSize: 10,
        marginRight: 10,
    },
})
