use plughost::{ChainSlot, PluginState, StatePurpose};
use std::{fs, io::Write};
pub fn save_tone(chain: &mut Chain, path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let bytes = chain.save_state(0, StatePurpose::Project)?.to_bytes();
    let dir = path.parent().ok_or("无效音色路径")?;
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    tmp.write_all(&bytes)?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    Ok(())
}
use plughost::{
    BlockContext, Chain, Events, Layout, ProcessMode, RealtimeConfig, RealtimeEndpoint, Scanner,
    SpawnOptions,
};
use std::path::Path;
pub struct Fx {
    endpoint: RealtimeEndpoint,
    events: Events,
    produced: Events,
    pub left: Vec<f32>,
    pub right: Vec<f32>,
}

impl Fx {
    pub fn open(
        path: &Path,
        rate: u32,
        size: usize,
        tone: Option<&Path>,
    ) -> Result<(Chain, Self), Box<dyn std::error::Error>> {
        let helper = std::env::current_exe()?;
        // The saved VST3 class ID avoids an extra native scan. The module path
        // still comes only from the validated local plugin directory.
        let slot = if let Some(file) = tone {
            let saved = PluginState::from_bytes(&fs::read(file)?)?;
            let plugin = plughost::PluginRef::vst3(path, saved.id().class_id().as_str());
            ChainSlot::new(plugin).with_state(saved)
        } else {
            let scanned = Scanner::without_cache(&helper).inspect(path)?;
            let (plugin, _) = scanned
                .plugins()
                .into_iter()
                .next()
                .ok_or("没有找到 VST3 音频插件")?;
            ChainSlot::new(plugin)
        };
        let mut chain = Chain::spawn(&helper, &[slot], &SpawnOptions::default())?;
        let mut config =
            chain.main_bus_config(rate as f64, size, Layout::Stereo, &[Layout::Stereo])?;
        config.mode = ProcessMode::Realtime;
        chain.prepare_audio(&config)?;
        let endpoint = chain.realtime_endpoint(&RealtimeConfig::new(size))?;
        chain.start_realtime()?;
        Ok((
            chain,
            Self {
                endpoint,
                events: Events::for_block(),
                produced: Events::for_block(),
                left: vec![0.; size],
                right: vec![0.; size],
            },
        ))
    }
    pub fn process(&mut self, mono: &[f32]) -> bool {
        let mut out = [self.left.as_mut_slice(), self.right.as_mut_slice()];
        self.endpoint
            .process_audio_f32(
                &BlockContext::new(mono.len()),
                &[mono, mono],
                &mut out,
                &[],
                &self.events,
                &mut self.produced,
            )
            .is_ok()
            && self.left.iter().chain(&self.right).all(|s| s.is_finite())
    }
}
